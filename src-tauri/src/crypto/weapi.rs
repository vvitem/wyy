use aes::Aes128;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use cbc::Encryptor;
use cipher::{block_padding::Pkcs7, BlockEncryptMut, KeyIvInit};
use num_bigint::BigUint;
use num_traits::Num;
use rand::{thread_rng, Rng};

const PRESET_KEY: &[u8; 16] = b"0CoJUm6Qyw8W8jud";
const IV: &[u8; 16] = b"0102030405060708";
const PUB_EXP: &str = "010001";
/// Standard NetEase weapi RSA modulus (hex).
const MODULUS: &str = "00e0b509f6259df8642dbc35662901477df22677ec152b5ff68ace615bb7b725152b3ab17a876aea8a5aa76d2e417629ec4ee341f56135fccf695280104e0312ecbda92557c93870114af6c9d05c4f7f0c3685b7a46bee255932575cce10b424d813cfe4875d3e82047b97ddef52741d546b8e289dc6935b3ece0462db0a22b8e7";
const BASE62: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

type Aes128CbcEnc = Encryptor<Aes128>;

fn aes_cbc_base64(data: &[u8], key: &[u8]) -> String {
    let mut buf = vec![0u8; data.len() + 16];
    buf[..data.len()].copy_from_slice(data);
    let encrypted = Aes128CbcEnc::new_from_slices(key, IV)
        .expect("aes key/iv")
        .encrypt_padded_mut::<Pkcs7>(&mut buf, data.len())
        .expect("aes encrypt");
    B64.encode(encrypted)
}

fn random_secret() -> String {
    let mut rng = thread_rng();
    (0..16)
        .map(|_| BASE62[rng.gen_range(0..BASE62.len())] as char)
        .collect()
}

fn rsa_encrypt(secret: &str) -> String {
    let reversed: String = secret.chars().rev().collect();
    let text = BigUint::from_bytes_be(reversed.as_bytes());
    let exp = BigUint::from_str_radix(PUB_EXP, 16).expect("exp");
    let modulus = BigUint::from_str_radix(MODULUS, 16).expect("mod");
    let enc = text.modpow(&exp, &modulus);
    let hex = enc.to_str_radix(16);
    format!("{:0>256}", hex)
}

pub fn weapi_encrypt(payload: &serde_json::Value) -> (String, String) {
    let text = payload.to_string();
    let secret = random_secret();
    let first = aes_cbc_base64(text.as_bytes(), PRESET_KEY);
    let params = aes_cbc_base64(first.as_bytes(), secret.as_bytes());
    let enc_sec_key = rsa_encrypt(&secret);
    (params, enc_sec_key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn weapi_round_shape() {
        let (params, key) = weapi_encrypt(&serde_json::json!({"type":1}));
        assert!(!params.is_empty());
        assert_eq!(key.len(), 256);
    }
}
