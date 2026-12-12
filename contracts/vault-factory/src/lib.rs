#![no_std]

use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, BytesN,
    ContractExecutable, Env,
};

#[contracttype]
enum Key {
    WasmHash,
}

#[contractevent]
pub struct VaultCreated {
    #[topic]
    pub owner: Address,
    pub vault: Address,
}

#[contract]
pub struct VaultFactory;

#[contractimpl]
impl VaultFactory {
    pub fn __constructor(env: Env, wasm_hash: BytesN<32>) {
        env.storage().instance().set(&Key::WasmHash, &wasm_hash);
    }

    pub fn wasm_hash(env: Env) -> BytesN<32> {
        env.storage().instance().get(&Key::WasmHash).unwrap()
    }

    pub fn create(
        env: Env,
        salt: BytesN<32>,
        owner: Address,
        keeper: Address,
        token_a: Address,
        token_b: Address,
    ) -> Address {
        owner.require_auth();
        let salt = env.crypto().sha256(&(owner.clone(), salt).to_xdr(&env));
        env.storage().instance().extend_ttl(17_280, 120_960);
        let vault = env.deployer().with_current_contract(salt).deploy_contract(
            ContractExecutable::Wasm(Self::wasm_hash(env.clone())),
            (owner.clone(), keeper, token_a, token_b),
        );
        VaultCreated {
            owner,
            vault: vault.clone(),
        }
        .publish(&env);
        vault
    }
}
