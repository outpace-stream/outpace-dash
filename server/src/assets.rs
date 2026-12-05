//! Static files of the built single-page app.

use std::borrow::Cow;
use std::collections::HashMap;

/// One static file ready to serve.
pub struct Asset {
    pub body: Cow<'static, [u8]>,
    pub content_type: Cow<'static, str>,
}

/// Where the app's files come from: the binary (production) or memory (tests).
pub trait AssetSource: Send + Sync + 'static {
    /// Looks up a file by its path relative to the app root, without a leading slash.
    fn get(&self, path: &str) -> Option<Asset>;
}

/// The Vite build output (`web/dist`), embedded at compile time.
///
/// Release builds carry the files inside the binary, so the image needs no data directory.
/// Debug builds read `web/dist` from disk on each request, which suits `pnpm build` iteration.
/// `allow_missing` lets the Rust crate build and test before the frontend has been built; the
/// server then answers app routes with 503 until a build is present.
#[derive(rust_embed::Embed)]
#[folder = "../web/dist/"]
#[allow_missing = true]
struct Dist;

pub struct EmbeddedAssets;

impl AssetSource for EmbeddedAssets {
    fn get(&self, path: &str) -> Option<Asset> {
        let file = Dist::get(path)?;
        Some(Asset {
            content_type: Cow::Owned(file.metadata.mimetype().to_owned()),
            body: file.data,
        })
    }
}

/// In-memory files, for tests.
#[derive(Default)]
pub struct MemoryAssets {
    files: HashMap<String, (&'static str, &'static [u8])>,
}

impl MemoryAssets {
    pub fn with(mut self, path: &str, content_type: &'static str, body: &'static [u8]) -> Self {
        self.files.insert(path.to_owned(), (content_type, body));
        self
    }
}

impl AssetSource for MemoryAssets {
    fn get(&self, path: &str) -> Option<Asset> {
        let (content_type, body) = self.files.get(path)?;
        Some(Asset {
            body: Cow::Borrowed(body),
            content_type: Cow::Borrowed(content_type),
        })
    }
}
