#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    Address, Bytes, Env, Executable, Vec,
};

/// A classic account holds at most 20 signers, so a chain has at most 20 links.
pub const MAX_LINKS: u32 = 20;
pub const MAX_LINK_BYTES: u32 = 2048;

const DAY_IN_LEDGERS: u32 = 17_280;
const INSTANCE_BUMP: u32 = 60 * DAY_IN_LEDGERS;
const INSTANCE_THRESHOLD: u32 = INSTANCE_BUMP - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AmountNotPositive = 1,
    AssetNotEnrolled = 2,
    DepositNotAccount = 3,
    DestinationNotContract = 4,
    DestinationIsSelf = 5,
    NoAssets = 6,
    DuplicateAsset = 7,
    NotStellarAsset = 8,
    DepositIsIssuer = 9,
    BadLinkCount = 10,
    BadLinkSize = 11,
    NoSuchLink = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub deposit: Address,
    pub destination: Address,
    pub assets: Vec<Address>,
    pub links: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Config,
    Link(u32),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Opened {
    #[topic]
    pub deposit: Address,
    #[topic]
    pub destination: Address,
    pub links: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Swept {
    #[topic]
    pub asset: Address,
    pub amount: i128,
}

#[contract]
pub struct Forwarder;

#[contractimpl]
impl Forwarder {
    /// Binds one keyless deposit account to one wallet, for good.
    ///
    /// `links` are the pre-authorized transaction envelopes the deposit account
    /// carries as its only signers. They are stored as given so anyone can read
    /// them back, hash them and compare with the signers on the account.
    pub fn __constructor(
        env: Env,
        deposit: Address,
        destination: Address,
        assets: Vec<Address>,
        links: Vec<Bytes>,
    ) {
        if strkey_prefix(&deposit) != b'G' {
            panic_with_error!(&env, Error::DepositNotAccount);
        }
        if strkey_prefix(&destination) != b'C' {
            panic_with_error!(&env, Error::DestinationNotContract);
        }
        if destination == env.current_contract_address() {
            panic_with_error!(&env, Error::DestinationIsSelf);
        }

        if assets.is_empty() {
            panic_with_error!(&env, Error::NoAssets);
        }
        for (i, asset) in assets.iter().enumerate() {
            if assets.iter().skip(i + 1).any(|other| other == asset) {
                panic_with_error!(&env, Error::DuplicateAsset);
            }
            if asset.executable() != Some(Executable::StellarAsset) {
                panic_with_error!(&env, Error::NotStellarAsset);
            }
            // A debit from the issuer mints, so an issuer could never be swept safely.
            if issued_by(&env, &asset, &deposit) {
                panic_with_error!(&env, Error::DepositIsIssuer);
            }
        }

        let count = links.len();
        if count == 0 || count > MAX_LINKS {
            panic_with_error!(&env, Error::BadLinkCount);
        }
        let max_ttl = env.storage().max_ttl();
        for (i, link) in links.iter().enumerate() {
            if link.is_empty() || link.len() > MAX_LINK_BYTES {
                panic_with_error!(&env, Error::BadLinkSize);
            }
            let key = DataKey::Link(i as u32);
            env.storage().persistent().set(&key, &link);
            env.storage()
                .persistent()
                .extend_ttl(&key, max_ttl, max_ttl);
        }

        env.storage().instance().set(
            &DataKey::Config,
            &Config {
                deposit: deposit.clone(),
                destination: destination.clone(),
                assets,
                links: count,
            },
        );

        Opened {
            deposit,
            destination,
            links: count,
        }
        .publish(&env);
    }

    /// Moves `amount` of `asset` from the deposit account to the wallet.
    ///
    /// Anyone may call this. The source and the destination were fixed at
    /// deployment and the caller chooses neither. The amount is an argument
    /// because the spendable part of an XLM balance is not the whole balance
    /// once the account carries its own reserve.
    pub fn sweep(env: Env, asset: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::AmountNotPositive);
        }
        let config = Self::config(env.clone());
        if !config.assets.contains(&asset) {
            return Err(Error::AssetNotEnrolled);
        }

        token::TokenClient::new(&env, &asset).transfer_from(
            &env.current_contract_address(),
            &config.deposit,
            &config.destination,
            &amount,
        );

        env.storage()
            .instance()
            .extend_ttl(INSTANCE_THRESHOLD, INSTANCE_BUMP);
        Swept { asset, amount }.publish(&env);
        Ok(())
    }

    pub fn config(env: Env) -> Config {
        env.storage().instance().get(&DataKey::Config).unwrap()
    }

    pub fn link(env: Env, index: u32) -> Result<Bytes, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Link(index))
            .ok_or(Error::NoSuchLink)
    }
}

/// `G` for a classic account, `C` for a contract. The deposit account does not
/// exist yet when the forwarder is deployed, so its kind is read from the
/// address itself, not from the ledger.
fn strkey_prefix(address: &Address) -> u8 {
    let mut buf = [0u8; 56];
    address.to_string().copy_into_slice(&mut buf);
    buf[0]
}

fn issued_by(env: &Env, asset: &Address, account: &Address) -> bool {
    // The asset contract names an issued asset "CODE:ISSUER" and lumens "native".
    let name = token::TokenClient::new(env, asset).name();
    let who = account.to_string();
    let (n, w) = (name.len() as usize, who.len() as usize);
    let mut name_buf = [0u8; 80];
    let mut who_buf = [0u8; 56];
    if w != who_buf.len() || n <= w || n > name_buf.len() {
        return false;
    }
    name.copy_into_slice(&mut name_buf[..n]);
    who.copy_into_slice(&mut who_buf);
    name_buf[n - w..n] == who_buf
}

#[cfg(test)]
mod test;
