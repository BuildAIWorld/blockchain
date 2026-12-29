#![cfg_attr(target_arch = "wasm32", no_std)]
use bls12_381::{
    G1Affine, G1Projective, G2Affine, G2Prepared, Gt,
    hash_to_curve::{ExpandMsgXmd, HashToCurve},
    multi_miller_loop,
};
use hex_literal::hex;
use sha2::{Digest, Sha256};

// Quicknet 52db9ba7…c84e971, bls-unchained-g1-rfc9380.
const PK: [u8; 96] = hex!(
    "83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d106451
     0d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a"
);
const DST: &[u8] = b"BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_";
const SUBMIT: [u8; 16] = hex!("474d0110f053e9283e06efa607000000");

pub fn valid(pulse: u32, signature: &[u8; 48]) -> bool {
    let Some(sig) = Option::<G1Affine>::from(G1Affine::from_compressed(signature)) else {
        return false;
    };
    if pulse == 0 || bool::from(sig.is_identity()) {
        return false;
    }
    let key = G2Affine::from_compressed(&PK).unwrap();
    let message = Sha256::digest(&u64::from(pulse).to_be_bytes());
    let h = <G1Projective as HashToCurve<ExpandMsgXmd<Sha256>>>::hash_to_curve(message, DST);
    multi_miller_loop(&[
        (&sig, &G2Prepared::from(-G2Affine::generator())),
        (&h.into(), &G2Prepared::from(key)),
    ])
    .final_exponentiation()
        == Gt::identity()
}

#[unsafe(no_mangle)]
extern "C" fn init() {}

#[unsafe(no_mangle)]
extern "C" fn handle() {
    use gstd::{ActorId, msg};
    assert_eq!(msg::value(), 0);
    assert_eq!(msg::size(), 88);
    let input = msg::load_bytes().unwrap();
    let pulse = u32::from_le_bytes(input[36..40].try_into().unwrap());
    assert!(valid(pulse, input[40..].try_into().unwrap()));
    let world = ActorId::new(input[..32].try_into().unwrap());
    let mut call = [0u8; 72];
    call[..16].copy_from_slice(&SUBMIT);
    call[16..].copy_from_slice(&input[32..]);
    msg::send_bytes(world, call, 0).unwrap();
}

#[test]
fn quicknet_round_is_unique() {
    let mut sig = hex!(
        "a125b604964f2cad8845290541e93f067253aae09256351961ce63edbdd73545980bbcf3eeb65ea9ae7611c9b553c655"
    );
    assert!(valid(35196525, &sig));
    assert!(!valid(35196526, &sig));
    sig[33] ^= 1;
    assert!(!valid(35196525, &sig));
    assert!(!valid(35196525, &[0; 48]));
    assert!(!valid(35196525, &G1Affine::identity().to_compressed()));
}
