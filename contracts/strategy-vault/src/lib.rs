#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, token,
    Address, Env, Map,
};

const PRICE_SCALE: i128 = 10_000_000;
const BPS: i128 = 10_000;
const MAX_PRICE_AGE: u64 = 300;
const MAX_PRICE_MOVE_BPS: i128 = 2_000;
const TTL_THRESHOLD: u32 = 120_960; // ~7 days
const TTL_EXTEND_TO: u32 = 535_680; // ~31 days, covers a monthly SIP interval

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    InvalidAmount = 1,
    UnsupportedToken = 2,
    InvalidStrategy = 3,
    UnknownStrategy = 4,
    StrategyInactive = 5,
    NotDue = 6,
    PriceInvalid = 7,
    PriceMoved = 8,
    LifetimeLimit = 9,
    InsufficientBalance = 10,
    ExecutionNotConfigured = 11,
    InvalidSettlement = 12,
    Arithmetic = 13,
    Reentrant = 14,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Kind {
    Sip,
    StopLoss,
    TakeProfit,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct StrategyParams {
    pub kind: Kind,
    pub sell_token: Address,
    pub buy_token: Address,
    pub amount_per_run: i128,
    pub interval_secs: u64,
    pub trigger_price: Option<i128>,
    pub max_slippage_bps: u32,
    pub max_total: i128,
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Strategy {
    pub terms: StrategyParams,
    pub spent: i128,
    pub next_run_at: u64,
    pub last_price: i128,
    pub paused: bool,
    pub cancelled: bool,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub owner: Address,
    pub keeper: Address,
    pub token_a: Address,
    pub token_b: Address,
    pub oracle: Option<Address>,
    pub router: Option<Address>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Execution {
    pub sold: i128,
    pub bought: i128,
}

#[contractclient(name = "OracleClient")]
pub trait PriceOracle {
    fn quote(env: Env, sell: Address, buy: Address) -> Quote;
}

#[contractclient(name = "RouterClient")]
pub trait SwapRouter {
    // The vault prepays the exact sell amount. The router sends the result back
    // to that vault in the same invocation, or the whole transaction rolls back.
    fn swap(env: Env, sell: Address, buy: Address, amount: i128, min_out: i128, vault: Address);
}

#[contracttype]
enum Key {
    Config,
    NextId,
    Strategy(u32),
    Locked,
}

#[contractevent]
pub struct FundsChanged {
    #[topic]
    pub asset: Address,
    pub amount: i128,
}

#[contractevent]
pub struct StrategyChanged {
    #[topic]
    pub id: u32,
    pub paused: bool,
    pub cancelled: bool,
}

#[contractevent]
pub struct StrategyExecuted {
    #[topic]
    pub id: u32,
    pub sold: i128,
    pub bought: i128,
}

#[contractevent]
pub struct ConfigChanged {
    pub keeper: Address,
    pub oracle: Option<Address>,
    pub router: Option<Address>,
}

type VaultResult<T> = Result<T, VaultError>;

#[contract]
pub struct StrategyVault;

#[contractimpl]
impl StrategyVault {
    pub fn __constructor(
        env: Env,
        owner: Address,
        keeper: Address,
        token_a: Address,
        token_b: Address,
    ) -> Result<(), VaultError> {
        if token_a == token_b {
            return Err(VaultError::UnsupportedToken);
        }
        env.storage().instance().set(
            &Key::Config,
            &Config {
                owner,
                keeper,
                token_a,
                token_b,
                oracle: None,
                router: None,
            },
        );
        extend_instance(&env);
        Ok(())
    }

    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&Key::Config).unwrap()
    }

    pub fn set_keeper(env: Env, keeper: Address) -> Result<(), VaultError> {
        let mut config = owner_config(&env)?;
        config.keeper = keeper;
        save_config(&env, config);
        Ok(())
    }

    pub fn set_execution(
        env: Env,
        oracle: Option<Address>,
        router: Option<Address>,
    ) -> Result<(), VaultError> {
        let mut config = owner_config(&env)?;
        if oracle.is_some() != router.is_some() {
            return Err(VaultError::ExecutionNotConfigured);
        }
        config.oracle = oracle;
        config.router = router;
        save_config(&env, config);
        Ok(())
    }

    pub fn balance(env: Env, asset: Address) -> Result<i128, VaultError> {
        check_asset(&Self::config(env.clone()), &asset)?;
        Ok(token::Client::new(&env, &asset).balance(&env.current_contract_address()))
    }

    pub fn balances(env: Env) -> Map<Address, i128> {
        let config = Self::config(env.clone());
        let vault = env.current_contract_address();
        let mut balances = Map::new(&env);
        for asset in [config.token_a, config.token_b] {
            let balance = token::Client::new(&env, &asset).balance(&vault);
            balances.set(asset, balance);
        }
        balances
    }

    pub fn deposit(env: Env, asset: Address, amount: i128) -> Result<(), VaultError> {
        let config = owner_config(&env)?;
        check_amount(&config, &asset, amount)?;
        let vault = env.current_contract_address();
        lock(&env);
        token::Client::new(&env, &asset).transfer(&config.owner, &vault, &amount);
        unlock(&env);
        FundsChanged { asset, amount }.publish(&env);
        Ok(())
    }

    pub fn withdraw(env: Env, asset: Address, amount: i128, to: Address) -> Result<(), VaultError> {
        let config = owner_config(&env)?;
        check_amount(&config, &asset, amount)?;
        lock(&env);
        if amount > Self::balance(env.clone(), asset.clone())? {
            return Err(VaultError::InsufficientBalance);
        }
        token::Client::new(&env, &asset).transfer(&env.current_contract_address(), &to, &amount);
        unlock(&env);
        FundsChanged {
            asset,
            amount: -amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn create_strategy(env: Env, terms: StrategyParams) -> Result<u32, VaultError> {
        let config = owner_config(&env)?;
        validate_terms(&env, &config, &terms)?;
        let quote = fresh_quote(&env, &config, &terms)?;
        let now = env.ledger().timestamp();

        let id: u32 = env.storage().instance().get(&Key::NextId).unwrap_or(0);
        let next = id.checked_add(1).ok_or(VaultError::Arithmetic)?;
        let strategy = Strategy {
            terms,
            spent: 0,
            next_run_at: now,
            last_price: quote.price,
            paused: false,
            cancelled: false,
        };
        env.storage().instance().set(&Key::NextId, &next);
        save_strategy(&env, id, &strategy);
        emit_strategy(&env, id, &strategy);
        Ok(id)
    }

    pub fn update_strategy(env: Env, id: u32, terms: StrategyParams) -> Result<(), VaultError> {
        let config = owner_config(&env)?;
        validate_terms(&env, &config, &terms)?;
        let mut strategy = Self::strategy(env.clone(), id)?;
        if strategy.cancelled
            || strategy.terms.kind != terms.kind
            || strategy.terms.sell_token != terms.sell_token
            || strategy.terms.buy_token != terms.buy_token
            || terms.max_total < strategy.spent
        {
            return Err(VaultError::InvalidStrategy);
        }
        // An owner update re-approves the current oracle price as the new reference.
        // This is how a SIP resumes after the market moved more than the guard allows.
        strategy.last_price = fresh_quote(&env, &config, &terms)?.price;
        strategy.terms = terms;
        save_strategy(&env, id, &strategy);
        emit_strategy(&env, id, &strategy);
        Ok(())
    }

    pub fn pause_strategy(env: Env, id: u32, paused: bool) -> Result<(), VaultError> {
        owner_config(&env)?;
        let mut strategy = Self::strategy(env.clone(), id)?;
        if strategy.cancelled {
            return Err(VaultError::StrategyInactive);
        }
        strategy.paused = paused;
        save_strategy(&env, id, &strategy);
        emit_strategy(&env, id, &strategy);
        Ok(())
    }

    pub fn cancel_strategy(env: Env, id: u32) -> Result<(), VaultError> {
        owner_config(&env)?;
        let mut strategy = Self::strategy(env.clone(), id)?;
        strategy.cancelled = true;
        save_strategy(&env, id, &strategy);
        emit_strategy(&env, id, &strategy);
        Ok(())
    }

    pub fn strategy(env: Env, id: u32) -> Result<Strategy, VaultError> {
        env.storage()
            .persistent()
            .get(&Key::Strategy(id))
            .ok_or(VaultError::UnknownStrategy)
    }

    pub fn execute(env: Env, id: u32) -> Result<Execution, VaultError> {
        ensure_unlocked(&env)?;
        let config = Self::config(env.clone());
        config.keeper.require_auth();
        let (oracle, router) = config
            .oracle
            .zip(config.router)
            .ok_or(VaultError::ExecutionNotConfigured)?;
        let mut strategy = Self::strategy(env.clone(), id)?;
        let now = env.ledger().timestamp();
        if strategy.paused || strategy.cancelled || now >= strategy.terms.expires_at {
            return Err(VaultError::StrategyInactive);
        }
        let terms = strategy.terms.clone();
        let spent = strategy
            .spent
            .checked_add(terms.amount_per_run)
            .ok_or(VaultError::Arithmetic)?;
        if spent > terms.max_total {
            return Err(VaultError::LifetimeLimit);
        }
        lock(&env);
        let quote = OracleClient::new(&env, &oracle).quote(&terms.sell_token, &terms.buy_token);
        let min_out = min_output(&strategy, &quote, now)?;

        // Non-recurring strategies can fill only once. Effects roll back if settlement fails.
        strategy.spent = spent;
        strategy.last_price = quote.price;
        if terms.kind == Kind::Sip {
            strategy.next_run_at = now
                .checked_add(terms.interval_secs)
                .ok_or(VaultError::Arithmetic)?;
        } else {
            strategy.cancelled = true;
        }
        extend_instance(&env);
        save_strategy(&env, id, &strategy);

        let vault = env.current_contract_address();
        let sell = token::Client::new(&env, &terms.sell_token);
        let buy = token::Client::new(&env, &terms.buy_token);
        let sold_before = sell.balance(&vault);
        let bought_before = buy.balance(&vault);
        let sell_after = sold_before
            .checked_sub(terms.amount_per_run)
            .filter(|balance| *balance >= 0)
            .ok_or(VaultError::InsufficientBalance)?;

        sell.transfer(&vault, &router, &terms.amount_per_run);
        RouterClient::new(&env, &router).swap(
            &terms.sell_token,
            &terms.buy_token,
            &terms.amount_per_run,
            &min_out,
            &vault,
        );
        let bought = buy
            .balance(&vault)
            .checked_sub(bought_before)
            .ok_or(VaultError::Arithmetic)?;
        if sell.balance(&vault) != sell_after || bought < min_out {
            return Err(VaultError::InvalidSettlement);
        }
        unlock(&env);
        StrategyExecuted {
            id,
            sold: terms.amount_per_run,
            bought,
        }
        .publish(&env);
        Ok(Execution {
            sold: terms.amount_per_run,
            bought,
        })
    }
}

fn extend_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn ensure_unlocked(env: &Env) -> VaultResult<()> {
    if env.storage().instance().has(&Key::Locked) {
        return Err(VaultError::Reentrant);
    }
    Ok(())
}

fn lock(env: &Env) {
    env.storage().instance().set(&Key::Locked, &true);
}

fn unlock(env: &Env) {
    env.storage().instance().remove(&Key::Locked);
}

fn owner_config(env: &Env) -> VaultResult<Config> {
    ensure_unlocked(env)?;
    let config = StrategyVault::config(env.clone());
    config.owner.require_auth();
    extend_instance(env);
    Ok(config)
}

fn save_config(env: &Env, config: Config) {
    env.storage().instance().set(&Key::Config, &config);
    ConfigChanged {
        keeper: config.keeper,
        oracle: config.oracle,
        router: config.router,
    }
    .publish(env);
}

fn check_asset(config: &Config, asset: &Address) -> VaultResult<()> {
    if *asset != config.token_a && *asset != config.token_b {
        return Err(VaultError::UnsupportedToken);
    }
    Ok(())
}

fn check_amount(config: &Config, asset: &Address, amount: i128) -> VaultResult<()> {
    check_asset(config, asset)?;
    if amount <= 0 {
        return Err(VaultError::InvalidAmount);
    }
    Ok(())
}

fn validate_terms(env: &Env, config: &Config, terms: &StrategyParams) -> VaultResult<()> {
    check_amount(config, &terms.sell_token, terms.amount_per_run)?;
    check_asset(config, &terms.buy_token)?;
    let valid_kind = match terms.kind {
        Kind::Sip => terms.interval_secs > 0 && terms.trigger_price.is_none(),
        _ => terms.interval_secs == 0 && terms.trigger_price.is_some_and(|price| price > 0),
    };
    if terms.sell_token == terms.buy_token
        || terms.max_total < terms.amount_per_run
        || terms.max_slippage_bps > 1_000
        || terms.expires_at <= env.ledger().timestamp()
        || !valid_kind
    {
        return Err(VaultError::InvalidStrategy);
    }
    Ok(())
}

fn save_strategy(env: &Env, id: u32, strategy: &Strategy) {
    let key = Key::Strategy(id);
    env.storage().persistent().set(&key, strategy);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn emit_strategy(env: &Env, id: u32, strategy: &Strategy) {
    StrategyChanged {
        id,
        paused: strategy.paused,
        cancelled: strategy.cancelled,
    }
    .publish(env);
}

fn fresh_quote(env: &Env, config: &Config, terms: &StrategyParams) -> VaultResult<Quote> {
    let oracle = config
        .oracle
        .clone()
        .ok_or(VaultError::ExecutionNotConfigured)?;
    lock(env);
    let quote = OracleClient::new(env, &oracle).quote(&terms.sell_token, &terms.buy_token);
    check_quote(&quote, env.ledger().timestamp())?;
    unlock(env);
    Ok(quote)
}

fn check_quote(quote: &Quote, now: u64) -> VaultResult<()> {
    if quote.price <= 0 || quote.timestamp > now || now - quote.timestamp > MAX_PRICE_AGE {
        return Err(VaultError::PriceInvalid);
    }
    Ok(())
}

fn min_output(strategy: &Strategy, quote: &Quote, now: u64) -> VaultResult<i128> {
    check_quote(quote, now)?;
    let terms = &strategy.terms;
    // Manipulation guard: the oracle price must stay within MAX_PRICE_MOVE_BPS of an
    // owner-approved reference. Triggers use the owner's trigger price; a SIP uses the
    // price of its last approval or fill.
    let previous = match terms.kind {
        Kind::Sip => strategy.last_price,
        _ => terms.trigger_price.ok_or(VaultError::InvalidStrategy)?,
    };
    let move_scaled = (quote.price - previous)
        .abs()
        .checked_mul(BPS)
        .ok_or(VaultError::Arithmetic)?;
    let limit = previous
        .checked_mul(MAX_PRICE_MOVE_BPS)
        .ok_or(VaultError::Arithmetic)?;
    if move_scaled > limit {
        return Err(VaultError::PriceMoved);
    }
    let due = match terms.kind {
        Kind::Sip => now >= strategy.next_run_at,
        Kind::StopLoss => quote.price <= terms.trigger_price.ok_or(VaultError::InvalidStrategy)?,
        Kind::TakeProfit => {
            quote.price >= terms.trigger_price.ok_or(VaultError::InvalidStrategy)?
        }
    };
    if !due {
        return Err(VaultError::NotDue);
    }

    let numerator = terms
        .amount_per_run
        .checked_mul(quote.price)
        .and_then(|value| value.checked_mul(BPS - i128::from(terms.max_slippage_bps)))
        .ok_or(VaultError::Arithmetic)?;
    let denominator = PRICE_SCALE * BPS;
    // Round up so the configured slippage bound is never weakened.
    Ok(numerator / denominator + i128::from(numerator % denominator != 0))
}

#[cfg(test)]
mod tests;
