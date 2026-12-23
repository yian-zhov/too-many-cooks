//! A TLS client for a browser worker. It turns sealed bytes into plain ones and back, and knows nothing of sockets or HTTP.
//! It speaks to the model providers and to nobody else, and trusts for each only the authorities that this one uses.
//! Chain, host name and dates are always checked: the type below has no option for it, and `dangerous()` is not called.
use std::io::{Read, Write};
use std::sync::{Arc, OnceLock};

use rustls::client::Resumption;
use rustls::crypto::ring::{self, cipher_suite};
use rustls::pki_types::{pem::PemObject, CertificateDer, ServerName};
use rustls::{ClientConfig, ClientConnection, RootCertStore};
use wasm_bindgen::prelude::*;

struct Provider {
    id: &'static str,
    host: &'static str,
    roots: &'static [u8],
    config: OnceLock<Arc<ClientConfig>>, // One for each, so that nothing learned from one provider is used with the other.
}

#[cfg(not(feature = "test-roots"))]
macro_rules! roots {
    ($file:literal) => {
        include_bytes!(concat!("../roots/", $file))
    };
}
#[cfg(feature = "test-roots")]
macro_rules! roots {
    ($file:literal) => {
        include_bytes!(concat!(env!("TEST_ROOTS"), "/", $file))
    };
}

static PROVIDERS: [Provider; 2] = [
    Provider { id: "deepseek", host: "api.deepseek.com", roots: roots!("amazon.pem"), config: OnceLock::new() },
    Provider { id: "gemini", host: "generativelanguage.googleapis.com", roots: roots!("google.pem"), config: OnceLock::new() },
];

fn fail(err: impl std::fmt::Display) -> JsError {
    JsError::new(&err.to_string())
}

impl Provider {
    fn config(&self) -> Result<Arc<ClientConfig>, JsError> {
        if let Some(known) = self.config.get() {
            return Ok(known.clone());
        }
        let mut store = RootCertStore::empty();
        for root in CertificateDer::pem_slice_iter(self.roots) {
            store.add(root.map_err(fail)?).map_err(fail)?;
        }
        let mut crypto = ring::default_provider();
        // Without AES instructions ChaCha20 is the faster one, so it is offered first.
        crypto.cipher_suites.sort_by_key(|suite| suite.suite() != cipher_suite::TLS13_CHACHA20_POLY1305_SHA256.suite());
        let mut config = ClientConfig::builder_with_provider(Arc::new(crypto))
            .with_protocol_versions(&[&rustls::version::TLS13])
            .map_err(fail)?
            .with_root_certificates(store)
            .with_no_client_auth();
        config.alpn_protocols = vec![b"http/1.1".to_vec()];
        config.resumption = Resumption::in_memory_sessions(8);
        Ok(self.config.get_or_init(|| Arc::new(config)).clone())
    }
}

#[wasm_bindgen]
pub struct Tls {
    conn: ClientConnection,
    host: &'static str,
    ended: bool,
}

#[wasm_bindgen]
impl Tls {
    #[wasm_bindgen(constructor)]
    pub fn new(provider: &str) -> Result<Tls, JsError> {
        let provider = PROVIDERS.iter().find(|one| one.id == provider).ok_or_else(|| JsError::new("no such provider"))?;
        let name = ServerName::try_from(provider.host).map_err(fail)?;
        let mut conn = ClientConnection::new(provider.config()?, name).map_err(fail)?;
        conn.set_buffer_limit(None);
        Ok(Tls { conn, host: provider.host, ended: false })
    }

    /// The name the server has to prove.
    #[wasm_bindgen(getter)]
    pub fn host(&self) -> String {
        self.host.to_owned()
    }

    /// Takes sealed bytes from the network and returns the plain ones they held.
    /// After an error `take` may still hold an alert for the other side.
    pub fn feed(&mut self, mut sealed: &[u8]) -> Result<Vec<u8>, JsError> {
        let mut plain = Vec::new();
        while !sealed.is_empty() {
            if self.conn.read_tls(&mut sealed).map_err(fail)? == 0 {
                break; // Nothing counts after the other side's goodbye.
            }
            let state = self.conn.process_new_packets().map_err(fail)?;
            self.ended |= state.peer_has_closed();
            let start = plain.len();
            plain.resize(start + state.plaintext_bytes_to_read(), 0);
            self.conn.reader().read_exact(&mut plain[start..]).map_err(fail)?;
        }
        Ok(plain)
    }

    /// Seals plain bytes. It refuses while the server has not proved who it is.
    pub fn send(&mut self, plain: &[u8]) -> Result<(), JsError> {
        if self.conn.is_handshaking() {
            return Err(JsError::new("the server has not proved who it is"));
        }
        self.conn.writer().write_all(plain).map_err(fail)
    }

    /// Sealed bytes that must go to the network.
    pub fn take(&mut self) -> Result<Vec<u8>, JsError> {
        let mut sealed = Vec::new();
        while self.conn.wants_write() {
            self.conn.write_tls(&mut sealed).map_err(fail)?;
        }
        Ok(sealed)
    }

    pub fn close(&mut self) {
        self.conn.send_close_notify();
    }

    #[wasm_bindgen(getter)]
    pub fn ready(&self) -> bool {
        !self.conn.is_handshaking()
    }

    /// The server has said goodbye, so the answer was not cut off on the way.
    #[wasm_bindgen(getter)]
    pub fn ended(&self) -> bool {
        self.ended
    }
}
