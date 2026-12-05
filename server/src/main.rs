use std::process::ExitCode;
use std::sync::Arc;

use outpace_dash::assets::EmbeddedAssets;
use outpace_dash::cli::{self, Command};
use outpace_dash::{VERSION, app, healthcheck};

#[tokio::main]
async fn main() -> ExitCode {
    let env_listen = std::env::var(cli::LISTEN_ENV).ok();
    let command = match cli::parse(std::env::args().skip(1), env_listen.as_deref()) {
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
        Command::Healthcheck { listen } => {
            let addr = healthcheck::probe_addr(listen);
            match healthcheck::check(addr).await {
                Ok(()) => ExitCode::SUCCESS,
                Err(err) => {
                    eprintln!("outpace-dash healthcheck: http://{addr}/healthz: {err}");
                    ExitCode::FAILURE
                }
            }
        }
        Command::Serve { listen } => match serve(listen).await {
            Ok(()) => ExitCode::SUCCESS,
            Err(err) => {
                eprintln!("outpace-dash: {err}");
                ExitCode::FAILURE
            }
        },
    }
}

async fn serve(listen: std::net::SocketAddr) -> std::io::Result<()> {
    let listener = tokio::net::TcpListener::bind(listen).await.map_err(|err| {
        std::io::Error::new(err.kind(), format!("cannot listen on {listen}: {err}"))
    })?;
    eprintln!(
        "outpace-dash {VERSION}: listening on http://{}",
        listener.local_addr()?
    );
    axum::serve(listener, app::router(Arc::new(EmbeddedAssets)))
        .with_graceful_shutdown(shutdown_signal())
        .await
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
