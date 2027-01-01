use std::process::ExitCode;
use std::sync::Arc;

use outpace_dash::addresses::{AddressStore, Addresses};
use outpace_dash::assets::EmbeddedAssets;
use outpace_dash::cli::{self, Command, Options};
use outpace_dash::config::{self, ConfigPath, store};
use outpace_dash::engines::EnginesApi;
use outpace_dash::events::{self, Hub};
use outpace_dash::geoip::{self, GeoIp};
use outpace_dash::guard::{self, HostGuard};
use outpace_dash::history::{self, History};
use outpace_dash::persistence;
use outpace_dash::proxy::{self, Proxy};
use outpace_dash::{VERSION, app, healthcheck, serve, upstream};

#[tokio::main]
async fn main() -> ExitCode {
    let command = match cli::parse(std::env::args().skip(1)) {
        Ok(command) => command,
        Err(err) => {
            eprintln!("outpace-dash: {err}\n\n{}", cli::USAGE);
            return ExitCode::from(2);
        }
    };

    match command {
        Command::Help => {
            print!("{}", cli::USAGE);
            ExitCode::SUCCESS
        }
        Command::Version => {
            println!("outpace-dash {VERSION}");
            ExitCode::SUCCESS
        }
        Command::Healthcheck(options) => {
            let env_listen = std::env::var(cli::LISTEN_ENV).ok();
            // Read the config file only when its `listen` could matter, as `serve` does.
            let file_listen =
                if cli::listen_overridden(options.listen.as_deref(), env_listen.as_deref()) {
                    None
                } else {
                    config::file_listen(&config_path(&options).path)
                };
            let listen = match cli::resolve_listen(
                options.listen.as_deref(),
                env_listen.as_deref(),
                file_listen,
            ) {
                Ok(listen) => listen,
                Err(err) => {
                    eprintln!("outpace-dash: {err}");
                    return ExitCode::from(2);
                }
            };
            let addr = healthcheck::probe_addr(listen);
            match healthcheck::check(addr).await {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("outpace-dash healthcheck: http://{addr}/healthz: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        Command::Serve(options) => match serve(options).await {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("outpace-dash: {err}");
                ExitCode::FAILURE
            }
        },
    }
}

fn config_path(options: &Options) -> ConfigPath {
    let env = std::env::var(config::CONFIG_ENV).ok();
    ConfigPath::resolve(options.config.as_deref(), env.as_deref())
}

async fn serve(options: Options) -> std::io::Result<()> {
    let invalid = |err: String| std::io::Error::new(std::io::ErrorKind::InvalidInput, err);
    let env = |name: &str| std::env::var(name).ok();
    let host_guard = HostGuard::from_env(
        env(guard::ALLOWED_HOSTS_ENV).as_deref(),
        env(guard::HOST_CHECK_ENV).as_deref(),
    )
    .map_err(invalid)?;
    let proxy_settings = proxy::Settings::from_env(
        env(proxy::MAX_CONNECTIONS_ENV).as_deref(),
        env(proxy::MAX_CONNECTIONS_PER_CLIENT_ENV).as_deref(),
    )
    .map_err(invalid)?;
    let event_settings =
        events::Settings::from_env(env(events::MAX_SUBSCRIBERS_ENV).as_deref()).map_err(invalid)?;
    let shortcut = std::env::var(config::ENGINE_ENV).ok();
    let mut loaded = store::load(config_path(&options), shortcut.as_deref())
        .await
        .map_err(invalid)?;
    let env_listen = std::env::var(cli::LISTEN_ENV).ok();
    let listen = cli::resolve_listen(
        options.listen.as_deref(),
        env_listen.as_deref(),
        loaded.listen,
    )
    .map_err(invalid)?;
    let overridden_by = if options.listen.is_some() {
        Some("--listen")
    } else if cli::listen_overridden(None, env_listen.as_deref()) {
        Some(cli::LISTEN_ENV)
    } else {
        None
    };
    if let (Some(file), Some(source)) = (loaded.listen, overridden_by)
        && file != listen
    {
        eprintln!("outpace-dash: config: the file's listen is overridden by {source}");
    }
    loaded.watcher.set_listen_overridden_by(overridden_by);

    let listener = tokio::net::TcpListener::bind(listen).await.map_err(|err| {
        std::io::Error::new(err.kind(), format!("cannot listen on {listen}: {err}"))
    })?;
    eprintln!(
        "outpace-dash {VERSION}: listening on http://{}",
        listener.local_addr()?
    );
    // The watcher swaps config snapshots; it never touches the listener.
    let watcher = tokio::spawn(loaded.watcher.run(store::POLL_INTERVAL));
    let tls = upstream::default_tls();
    let hub = Hub::new(loaded.handle.clone(), &tls, event_settings);
    let persistence = persistence::from_env(
        env(persistence::ENV).as_deref(),
        env("XDG_STATE_HOME").as_deref(),
        env("HOME").as_deref(),
    )
    .await;
    let addresses = Addresses::new(
        loaded.handle.clone(),
        match &persistence {
            Ok(store) => Ok(store.clone() as Arc<dyn AddressStore>),
            Err(reason) => Err(reason.clone()),
        },
    );
    let play_history = match persistence {
        Ok(store) => History::new(store),
        Err(reason) => {
            eprintln!("outpace-dash: persistence: {reason}");
            History::unavailable(reason)
        }
    };
    let recorder = history::recorder::spawn(loaded.handle.clone(), &tls, play_history.clone());
    let router = app::router(app::Services {
        assets: Arc::new(EmbeddedAssets),
        engines: Arc::new(EnginesApi::new(loaded.handle.clone(), &tls)),
        proxy: Proxy::new(loaded.handle, &tls, proxy_settings),
        events: hub.clone(),
        history: play_history,
        addresses,
        geoip: GeoIp::from_env(env(geoip::DB_ENV).as_deref()),
        host_guard,
    });
    // Open event feeds never end on their own: close them so the graceful drain can finish.
    let shutdown = async move {
        shutdown_signal().await;
        hub.shutdown();
    };
    let result = serve::serve(
        listener,
        router,
        serve::HEADER_READ_TIMEOUT,
        serve::DRAIN_TIMEOUT,
        shutdown,
    )
    .await;
    watcher.abort();
    recorder.abort();
    result
}

/// Resolves on Ctrl-C or SIGTERM (`docker stop`).
async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let terminate = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();
    tokio::select! {
        () = ctrl_c => {}
        () = terminate => {}
    }
}
