//! Names for history rows the engine has no title for, from the engine's channel lists.
//!
//! A TVBus stream never has a title, so its row would show only an id. When the recorder signals
//! that there may be unnamed rows, this waits for [`SETTLE`] (the writer catches up, and an Ace
//! title usually arrives), and if rows are still unnamed fetches the engine's `/channels` once
//! and fills in the matches ([`Change::Named`]). Signals during a lookup collapse into one more.
//! An engine without lists answers `404`, which leaves the rows as they are.

use std::borrow::Cow;
use std::collections::HashMap;
use std::time::Duration;

use axum::http::StatusCode;
use http_body_util::{BodyExt, Limited};
use serde::Deserialize;
use tokio::sync::Notify;

use super::recorder::clamp;
use super::{Change, History, MAX_ROWS, Sighting};
use crate::config::Engine;
use crate::events::hub::HttpClient;
use crate::events::streams::normalize;
use crate::events::worker::engine_get;

const SETTLE: Duration = Duration::from_millis(if cfg!(test) { 20 } else { 3000 });
const FETCH_TIMEOUT: Duration = Duration::from_secs(10);
/// The engine keeps its whole list library under 8 MiB.
const MAX_CHANNELS_BYTES: usize = 8 * 1024 * 1024;

#[derive(Deserialize)]
struct Channel<'a> {
    #[serde(borrow)]
    network: Cow<'a, str>,
    #[serde(borrow)]
    id: Cow<'a, str>,
    #[serde(borrow)]
    name: Cow<'a, str>,
}

/// Names rows of `engine` each time `unnamed` is signalled, forever.
pub(super) async fn run(client: &HttpClient, engine: &Engine, history: &History, unnamed: &Notify) {
    loop {
        unnamed.notified().await;
        tokio::time::sleep(SETTLE).await;
        if let Err(err) = fill(client, engine, history).await {
            eprintln!(
                "outpace-dash: history: naming streams of engine {} failed: {err}",
                engine.id
            );
        }
    }
}

async fn fill(client: &HttpClient, engine: &Engine, history: &History) -> Result<(), String> {
    let rows = history.list(Some(engine.id.clone()), MAX_ROWS).await?;
    let wanted: Vec<(String, String)> = rows
        .into_iter()
        .filter(|row| row.name.is_none())
        .map(|row| (row.network, row.id))
        .collect();
    if wanted.is_empty() {
        return Ok(());
    }
    let Some(body) = tokio::time::timeout(FETCH_TIMEOUT, channels(client, engine))
        .await
        .map_err(|_| "the engine did not answer /channels in time".to_owned())??
    else {
        return Ok(());
    };
    let changes = matches(&engine.id, wanted, &body)?;
    if changes.is_empty() {
        return Ok(());
    }
    history.apply(changes).await
}

/// The engine's `/channels` answer, or `None` when it has no lists.
async fn channels(
    client: &HttpClient,
    engine: &Engine,
) -> Result<Option<axum::body::Bytes>, String> {
    let request = engine_get(engine, "/channels", "application/json")?;
    let response = client
        .request(request)
        .await
        .map_err(|err| crate::upstream::root_cause(&err))?;
    match response.status() {
        StatusCode::OK => {}
        StatusCode::NOT_FOUND => return Ok(None),
        status => {
            return Err(format!(
                "the engine answered /channels with HTTP {}",
                status.as_u16()
            ));
        }
    }
    let body = Limited::new(response.into_body(), MAX_CHANNELS_BYTES)
        .collect()
        .await
        .map_err(|_| "the engine's /channels answer was too large or cut short".to_owned())?;
    Ok(Some(body.to_bytes()))
}

/// A [`Change::Named`] for each of the `wanted` `(network, id)` rows that `body` names. The first
/// channel of a stream wins; a channel named after its own id has no name worth keeping.
fn matches(
    engine: &str,
    wanted: Vec<(String, String)>,
    body: &[u8],
) -> Result<Vec<Change>, String> {
    let channels: Vec<Channel> = serde_json::from_slice(body)
        .map_err(|_| "the engine sent a malformed /channels answer".to_owned())?;
    // By id first, so the lookup needs no allocation beyond the normalized id.
    let mut wanted: HashMap<String, Vec<String>> =
        wanted
            .into_iter()
            .fold(HashMap::new(), |mut map, (network, id)| {
                map.entry(id).or_default().push(network);
                map
            });
    let mut changes = Vec::new();
    for channel in channels {
        let name = channel.name.trim();
        if name.is_empty() || name == channel.id {
            continue;
        }
        let Some(id) = normalize(&channel.network, &channel.id) else {
            continue;
        };
        let Some(networks) = wanted.get_mut(&id) else {
            continue;
        };
        let Some(at) = networks.iter().position(|n| *n == channel.network) else {
            continue;
        };
        changes.push(Change::Named(Sighting {
            engine: engine.to_owned(),
            network: networks.swap_remove(at),
            id,
            name: Some(clamp(name)),
            at_ms: 0,
        }));
    }
    Ok(changes)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEX: &str = "0123456789abcdef0123456789abcdef01234567";

    fn named(wanted: &[(&str, &str)], body: &str) -> Vec<(String, String, String)> {
        let wanted = wanted
            .iter()
            .map(|(n, i)| ((*n).to_owned(), (*i).to_owned()))
            .collect();
        matches("home", wanted, body.as_bytes())
            .unwrap()
            .into_iter()
            .map(|change| match change {
                Change::Named(s) => (s.network, s.id, s.name.unwrap()),
                other => panic!("{other:?}"),
            })
            .collect()
    }

    #[test]
    fn the_first_named_channel_of_the_same_stream_wins() {
        let body = r#"[
            {"network":"ace","id":"A","name":"Other network"},
            {"network":"tvbus","id":"a","name":"Other case"},
            {"network":"tvbus","id":"A","name":"A"},
            {"network":"tvbus","id":"A","name":" One \"HD\" ","group":""},
            {"network":"tvbus","id":"A","name":"Two"}]"#;
        assert_eq!(
            named(&[("tvbus", "A"), ("tvbus", "B")], body),
            [("tvbus".into(), "A".into(), "One \"HD\"".into())]
        );
    }

    #[test]
    fn ace_ids_match_in_the_engines_spelling() {
        let body = format!(r#"[{{"network":"ace","id":"{HEX}","name":"One"}}]"#);
        let id = format!("cid:{HEX}");
        assert_eq!(
            named(&[("ace", &id)], &body),
            [("ace".into(), id.clone(), "One".into())]
        );
    }

    #[test]
    fn a_malformed_answer_is_an_error() {
        assert!(matches("home", Vec::new(), b"{}").is_err());
    }
}
