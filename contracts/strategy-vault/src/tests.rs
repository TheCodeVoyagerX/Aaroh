use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
};

#[contract]
struct Oracle;

#[contractimpl]
impl Oracle {
    pub fn set(env: Env, price: i128, timestamp: u64) {
        env.storage()
            .instance()
            .set(&0, &Quote { price, timestamp });
    }

    pub fn quote(env: Env, _sell: Address, _buy: Address) -> Quote {
        env.storage().instance().get(&0).unwrap()
    }
}

#[contract]
struct Router;

#[contractimpl]
impl Router {
    pub fn set_output(env: Env, output: i128) {
        env.storage().instance().set(&0, &output);
    }

    pub fn swap(
        env: Env,
        _sell: Address,
        buy: Address,
        _amount: i128,
        _min_out: i128,
        vault: Address,
    ) {
        let output = env.storage().instance().get(&0).unwrap_or(200);
        token::Client::new(&env, &buy).transfer(&env.current_contract_address(), &vault, &output);
    }
}

struct Fixture {
    env: Env,
    owner: Address,
    vault: Address,
    sell: Address,
    buy: Address,
    oracle: Address,
    router: Address,
}

impl Fixture {
    fn new() -> Self {
        let env = Env::default();
        env.ledger().with_mut(|info| info.timestamp = 1_000);
        env.mock_all_auths();

        let owner = Address::generate(&env);
        let keeper = Address::generate(&env);
        let sell = env
            .register_stellar_asset_contract_v2(owner.clone())
            .address();
        let buy = env
            .register_stellar_asset_contract_v2(owner.clone())
            .address();
        let vault = env.register(
            StrategyVault,
            (owner.clone(), keeper, sell.clone(), buy.clone()),
        );
        let oracle = env.register(Oracle, ());
        let router = env.register(Router, ());
        StellarAssetClient::new(&env, &sell).mint(&owner, &500);
        StellarAssetClient::new(&env, &buy).mint(&router, &1_000);
        OracleClient::new(&env, &oracle).set(&(2 * PRICE_SCALE), &1_000);
        Self {
            env,
            owner,
            vault,
            sell,
            buy,
            oracle,
            router,
        }
    }

    fn client(&self) -> StrategyVaultClient<'_> {
        StrategyVaultClient::new(&self.env, &self.vault)
    }

    fn terms(&self) -> StrategyParams {
        StrategyParams {
            kind: Kind::Sip,
            sell_token: self.sell.clone(),
            buy_token: self.buy.clone(),
            amount_per_run: 100,
            interval_secs: 60,
            trigger_price: None,
            max_slippage_bps: 100,
            max_total: 200,
            expires_at: 2_000,
        }
    }

    fn enable_and_deposit(&self) {
        let vault = self.client();
        vault.set_execution(&Some(self.oracle.clone()), &Some(self.router.clone()));
        vault.deposit(&self.sell, &300);
    }

    fn time(&self, timestamp: u64) {
        self.env
            .ledger()
            .with_mut(|info| info.timestamp = timestamp);
    }
}

#[test]
fn custody_requires_owner_auth_and_withdraws_without_a_router() {
    let fixture = Fixture::new();
    let vault = fixture.client();
    assert!(vault.config().router.is_none());
    fixture.env.mock_auths(&[]);
    assert!(vault.try_deposit(&fixture.sell, &100).is_err());
    fixture.env.mock_all_auths();
    vault.deposit(&fixture.sell, &100);
    fixture.env.mock_auths(&[]);
    assert!(vault
        .try_withdraw(&fixture.sell, &100, &fixture.owner)
        .is_err());
    fixture.env.mock_all_auths();
    vault.withdraw(&fixture.sell, &100, &fixture.owner);
    assert_eq!(vault.balance(&fixture.sell), 0);
    assert_eq!(vault.balances().get(fixture.sell.clone()), Some(0));
    assert_eq!(vault.balances().get(fixture.buy.clone()), Some(0));
    assert_eq!(
        token::Client::new(&fixture.env, &fixture.sell).balance(&fixture.owner),
        500
    );
}

#[test]
fn keeper_cadence_and_lifetime_cap_are_enforced() {
    let fixture = Fixture::new();
    let vault = fixture.client();
    assert_eq!(
        vault.try_create_strategy(&fixture.terms()),
        Err(Ok(VaultError::ExecutionNotConfigured))
    );
    fixture.enable_and_deposit();
    let id = vault.create_strategy(&fixture.terms());
    fixture.env.mock_auths(&[]);
    assert!(vault.try_execute(&id).is_err());
    fixture.env.mock_all_auths();
    assert_eq!(
        vault.execute(&id),
        Execution {
            sold: 100,
            bought: 200
        }
    );
    assert_eq!(vault.balance(&fixture.buy), 200);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::NotDue)));
    fixture.time(1_060);
    vault.execute(&id);
    fixture.time(1_120);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::LifetimeLimit)));
}

#[test]
fn stale_prices_and_short_settlement_roll_back() {
    let fixture = Fixture::new();
    fixture.enable_and_deposit();
    let vault = fixture.client();
    let id = vault.create_strategy(&fixture.terms());
    fixture.time(1_301);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::PriceInvalid)));
    assert_eq!(
        vault.try_create_strategy(&fixture.terms()),
        Err(Ok(VaultError::PriceInvalid))
    );

    OracleClient::new(&fixture.env, &fixture.oracle).set(&(3 * PRICE_SCALE), &1_301);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::PriceMoved)));

    OracleClient::new(&fixture.env, &fixture.oracle).set(&(2 * PRICE_SCALE), &1_301);
    RouterClient::new(&fixture.env, &fixture.router).set_output(&197);
    assert_eq!(
        vault.try_execute(&id),
        Err(Ok(VaultError::InvalidSettlement))
    );
    assert_eq!(vault.strategy(&id).spent, 0);
    assert_eq!(vault.balance(&fixture.sell), 300);
    assert_eq!(vault.balance(&fixture.buy), 0);

    RouterClient::new(&fixture.env, &fixture.router).set_output(&198);
    assert_eq!(vault.execute(&id).bought, 198);
    fixture.time(1_361);
    OracleClient::new(&fixture.env, &fixture.oracle).set(&(3 * PRICE_SCALE), &1_361);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::PriceMoved)));
}

#[test]
fn trigger_is_one_shot_and_cancelled_strategy_cannot_resume() {
    let fixture = Fixture::new();
    fixture.enable_and_deposit();
    let vault = fixture.client();
    let mut terms = fixture.terms();
    terms.kind = Kind::StopLoss;
    terms.interval_secs = 0;
    terms.trigger_price = Some(18 * PRICE_SCALE / 10);
    let id = vault.create_strategy(&terms);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::NotDue)));

    vault.pause_strategy(&id, &true);
    assert_eq!(
        vault.try_execute(&id),
        Err(Ok(VaultError::StrategyInactive))
    );
    vault.pause_strategy(&id, &false);
    OracleClient::new(&fixture.env, &fixture.oracle).set(&(18 * PRICE_SCALE / 10), &1_000);
    vault.execute(&id);
    assert_eq!(
        vault.try_execute(&id),
        Err(Ok(VaultError::StrategyInactive))
    );
    assert_eq!(
        vault.try_pause_strategy(&id, &false),
        Err(Ok(VaultError::StrategyInactive))
    );

    let expiring_id = vault.create_strategy(&fixture.terms());
    fixture.time(2_000);
    assert_eq!(
        vault.try_execute(&expiring_id),
        Err(Ok(VaultError::StrategyInactive))
    );
}

#[test]
fn take_profit_requires_trigger_and_pays_only_the_vault() {
    let fixture = Fixture::new();
    fixture.enable_and_deposit();
    let vault = fixture.client();
    let mut terms = fixture.terms();
    terms.kind = Kind::TakeProfit;
    terms.interval_secs = 0;
    terms.trigger_price = Some(22 * PRICE_SCALE / 10);

    terms.max_slippage_bps = 1_001;
    assert_eq!(
        vault.try_create_strategy(&terms),
        Err(Ok(VaultError::InvalidStrategy))
    );
    terms.max_slippage_bps = 100;

    let id = vault.create_strategy(&terms);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::NotDue)));
    OracleClient::new(&fixture.env, &fixture.oracle).set(&(22 * PRICE_SCALE / 10), &1_000);
    RouterClient::new(&fixture.env, &fixture.router).set_output(&218);
    assert_eq!(
        vault.execute(&id),
        Execution {
            sold: 100,
            bought: 218
        }
    );
    assert_eq!(vault.balance(&fixture.buy), 218);
    assert_eq!(
        token::Client::new(&fixture.env, &fixture.buy).balance(&fixture.owner),
        0
    );
}

#[test]
fn stop_loss_far_below_creation_price_can_execute() {
    let fixture = Fixture::new();
    fixture.enable_and_deposit();
    let vault = fixture.client();
    let mut terms = fixture.terms();
    terms.kind = Kind::StopLoss;
    terms.interval_secs = 0;
    // Created at 2.0; owner wants to sell at 1.5 (25% below).
    terms.trigger_price = Some(15 * PRICE_SCALE / 10);
    let id = vault.create_strategy(&terms);

    OracleClient::new(&fixture.env, &fixture.oracle).set(&(15 * PRICE_SCALE / 10), &1_000);
    RouterClient::new(&fixture.env, &fixture.router).set_output(&149);
    assert_eq!(vault.execute(&id).bought, 149);
}

#[test]
fn sip_after_large_drift_needs_owner_confirmation_then_resumes() {
    let fixture = Fixture::new();
    fixture.enable_and_deposit();
    let vault = fixture.client();
    let id = vault.create_strategy(&fixture.terms());

    // Price drifts 50% before the next run.
    fixture.time(1_100);
    OracleClient::new(&fixture.env, &fixture.oracle).set(&(3 * PRICE_SCALE), &1_100);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::PriceMoved)));

    // The owner re-approves the strategy at the new price; it resumes.
    vault.update_strategy(&id, &fixture.terms());
    assert_eq!(vault.strategy(&id).last_price, 3 * PRICE_SCALE);
    RouterClient::new(&fixture.env, &fixture.router).set_output(&297);
    assert_eq!(vault.execute(&id).bought, 297);
}

#[test]
fn trigger_guard_rejects_a_price_far_beyond_the_trigger() {
    let fixture = Fixture::new();
    fixture.enable_and_deposit();
    let vault = fixture.client();
    let mut terms = fixture.terms();
    terms.kind = Kind::StopLoss;
    terms.interval_secs = 0;
    terms.trigger_price = Some(18 * PRICE_SCALE / 10);
    let id = vault.create_strategy(&terms);

    // A manipulated or broken oracle reports 1.0, 44% below the trigger.
    OracleClient::new(&fixture.env, &fixture.oracle).set(&PRICE_SCALE, &1_000);
    assert_eq!(vault.try_execute(&id), Err(Ok(VaultError::PriceMoved)));
    assert_eq!(vault.strategy(&id).spent, 0);
    assert_eq!(vault.balance(&fixture.sell), 300);
}
