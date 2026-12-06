//! An incremental Server-Sent Events parser for engine feeds, following the WHATWG
//! `text/event-stream` rules: `\n`, `\r\n` and lone `\r` line endings, `:` comments, one optional
//! space after the field colon, several `data:` lines joined with `\n`, and dispatch on a blank
//! line (an event without data is dropped). `retry:` is ignored: reconnect timing is the
//! dashboard's own.
//!
//! Memory is bounded: a partial line plus the event being collected never exceeds the limit
//! given to [`Parser::new`]; a larger event is an error, which the caller treats as a broken
//! connection.

/// One dispatched event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Event {
    /// The `event:` field, or `message` when absent.
    pub kind: String,
    /// `data:` lines joined with `\n`.
    pub data: Vec<u8>,
    /// The `id:` field when it was a decimal number.
    pub id: Option<u64>,
}

/// An event or line exceeded the parser's limit.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TooLarge;

impl std::fmt::Display for TooLarge {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the engine sent an event larger than the dashboard accepts")
    }
}

impl std::error::Error for TooLarge {}

/// Parser state carried between chunks.
#[derive(Debug)]
pub struct Parser {
    max: usize,
    /// A line split across chunks.
    partial: Vec<u8>,
    /// The previous chunk ended in `\r`: a leading `\n` belongs to that line ending.
    skip_lf: bool,
    kind: Option<String>,
    data: Vec<u8>,
    has_data: bool,
    id: Option<u64>,
}

impl Parser {
    /// A parser that refuses events (and lines) longer than `max` bytes.
    pub fn new(max: usize) -> Self {
        Self {
            max,
            partial: Vec::new(),
            skip_lf: false,
            kind: None,
            data: Vec::new(),
            has_data: false,
            id: None,
        }
    }

    /// Feeds one chunk, calling `out` for every event it completes.
    pub fn feed(&mut self, mut chunk: &[u8], out: &mut impl FnMut(Event)) -> Result<(), TooLarge> {
        if self.skip_lf {
            self.skip_lf = false;
            if let Some(rest) = chunk.strip_prefix(b"\n") {
                chunk = rest;
            }
        }
        while let Some(end) = chunk.iter().position(|&b| b == b'\n' || b == b'\r') {
            let line_end = chunk[end];
            if self.partial.is_empty() {
                self.check(end)?;
                self.line(&chunk[..end], out);
            } else {
                self.check(self.partial.len() + end)?;
                let mut line = std::mem::take(&mut self.partial);
                line.extend_from_slice(&chunk[..end]);
                self.line(&line, out);
                line.clear();
                // Keep the allocation for the next split line.
                self.partial = line;
            }
            chunk = &chunk[end + 1..];
            if line_end == b'\r' {
                match chunk.first() {
                    Some(b'\n') => chunk = &chunk[1..],
                    Some(_) => {}
                    None => self.skip_lf = true,
                }
            }
        }
        if !chunk.is_empty() {
            self.check(self.partial.len() + chunk.len())?;
            self.partial.extend_from_slice(chunk);
        }
        Ok(())
    }

    /// A line of `len` bytes still fits next to the event collected so far.
    fn check(&self, len: usize) -> Result<(), TooLarge> {
        if len.saturating_add(self.data.len()) > self.max {
            Err(TooLarge)
        } else {
            Ok(())
        }
    }

    fn line(&mut self, line: &[u8], out: &mut impl FnMut(Event)) {
        if line.is_empty() {
            self.dispatch(out);
            return;
        }
        if line[0] == b':' {
            return;
        }
        let (field, value) = match line.iter().position(|&b| b == b':') {
            Some(colon) => {
                let value = &line[colon + 1..];
                (&line[..colon], value.strip_prefix(b" ").unwrap_or(value))
            }
            None => (line, &b""[..]),
        };
        match field {
            b"event" => self.kind = Some(String::from_utf8_lossy(value).into_owned()),
            b"data" => {
                if self.has_data {
                    self.data.push(b'\n');
                }
                self.data.extend_from_slice(value);
                self.has_data = true;
            }
            b"id" => {
                self.id = std::str::from_utf8(value).ok().and_then(|v| v.parse().ok());
            }
            _ => {}
        }
    }

    fn dispatch(&mut self, out: &mut impl FnMut(Event)) {
        let kind = self.kind.take();
        if !self.has_data {
            self.data.clear();
            return;
        }
        self.has_data = false;
        let data = std::mem::take(&mut self.data);
        out(Event {
            kind: kind.unwrap_or_else(|| "message".to_owned()),
            data,
            // The last event id persists across events, as in browsers.
            id: self.id,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_chunks(max: usize, chunks: &[&[u8]]) -> Result<Vec<Event>, TooLarge> {
        let mut parser = Parser::new(max);
        let mut events = Vec::new();
        for chunk in chunks {
            parser.feed(chunk, &mut |event| events.push(event))?;
        }
        Ok(events)
    }

    fn event(kind: &str, data: &str, id: Option<u64>) -> Event {
        Event {
            kind: kind.to_owned(),
            data: data.as_bytes().to_vec(),
            id,
        }
    }

    #[test]
    fn parses_engine_frames() {
        let input =
            b"id: 42\nevent: stream_started\ndata: {\"a\":1}\nretry: 3000\n\n: keep-alive\n\n";
        assert_eq!(
            parse_chunks(1024, &[input]).unwrap(),
            vec![event("stream_started", "{\"a\":1}", Some(42))]
        );
    }

    #[test]
    fn every_line_ending_and_any_split() {
        let input: &[u8] = b"event: a\r\ndata: 1\r\rdata:2\ndata:  3\r\n\r\nid: 7\ndata: x\n\n";
        let expected = vec![
            event("a", "1", None),
            event("message", "2\n 3", None),
            event("message", "x", Some(7)),
        ];
        assert_eq!(parse_chunks(1024, &[input]).unwrap(), expected);
        // Byte by byte, including a `\r` | `\n` split.
        let bytes: Vec<&[u8]> = input.chunks(1).collect();
        assert_eq!(parse_chunks(1024, &bytes).unwrap(), expected);
        for split in 0..input.len() {
            let (a, b) = input.split_at(split);
            assert_eq!(parse_chunks(1024, &[a, b]).unwrap(), expected, "{split}");
        }
    }

    #[test]
    fn events_without_data_are_dropped() {
        assert_eq!(
            parse_chunks(1024, &[b"event: x\n\nfield\n\n"]).unwrap(),
            vec![]
        );
    }

    #[test]
    fn oversized_events_are_refused() {
        assert_eq!(parse_chunks(8, &[b"data: 0123456789\n\n"]), Err(TooLarge));
        // Across chunks and across data lines.
        assert_eq!(parse_chunks(8, &[b"data: 01", b"23456789"]), Err(TooLarge));
        assert_eq!(
            parse_chunks(12, &[b"data: 1234\ndata: 5678\n"]),
            Err(TooLarge)
        );
        assert!(parse_chunks(16, &[b"data: 1234\n\ndata: 5678\n\n"]).is_ok());
    }
}
