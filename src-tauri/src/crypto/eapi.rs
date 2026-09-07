use aes::Aes128;
use cipher::{block_padding::Pkcs7, BlockEncryptMut, KeyInit};
use ecb::Encryptor;
use md5::{Digest, Md5};

type Aes128EcbEnc = Encryptor<Aes128>;

fn aes_ecb_hex(data: &[u8]) -> String {
    // Node Buffer.from('e82ckenh8g72gb9') is 15 bytes; AES-128 keys are 16 — zero-pad.
    let mut key = [0u8; 16];
    let raw = b"e82ckenh8g72gb9";
    key[..raw.len()].copy_from_slice(raw);

    let mut buf = vec![0u8; data.len() + 16];
    buf[..data.len()].copy_from_slice(data);
    let encrypted = Aes128EcbEnc::new_from_slice(&key)
        .expect("eapi key")
        .encrypt_padded_mut::<Pkcs7>(&mut buf, data.len())
        .expect("eapi encrypt");
    hex::encode_upper(encrypted)
}

/// `url_path` example: `/api/song/enhance/player/url/v1`
pub fn eapi_encrypt(url_path: &str, payload: &serde_json::Value) -> String {
    let text = payload.to_string();
    let message = format!("nobody{url_path}use{text}md5forencrypt");
    let digest = hex::encode(Md5::digest(message.as_bytes()));
    let data = format!("{url_path}-36cd479b6b5-{text}-36cd479b6b5-{digest}");
    aes_ecb_hex(data.as_bytes())
}
