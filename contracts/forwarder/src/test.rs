extern crate std;

use crate::{Config, Error, Forwarder, ForwarderClient, Opened, Swept, MAX_LINKS, MAX_LINK_BYTES};
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{self, Limits, WriteXdr},
    Address, Bytes, Env, Event as _, String, TryFromVal, Vec,
};
use std::rc::Rc;

const BASE_RESERVE: i64 = 5_000_000;
const MAX_TTL: u32 = 3_110_400;

fn env() -> Env {
    let env = Env::default();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.base_reserve = BASE_RESERVE as u32;
        l.min_persistent_entry_ttl = 2_073_600;
        l.min_temp_entry_ttl = 17_280;
        l.max_entry_ttl = MAX_TTL;
    });
    env
}

fn account_id(seed: u8) -> xdr::AccountId {
    xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(
        [seed; 32],
    )))
}

fn add_entry(env: &Env, key: xdr::LedgerKey, data: xdr::LedgerEntryData) {
    let entry = xdr::LedgerEntry {
        data,
        last_modified_ledger_seq: 0,
        ext: xdr::LedgerEntryExt::V0,
    };
    env.host()
        .add_ledger_entry(&Rc::new(key), &Rc::new(entry), None)
        .unwrap();
}

/// A classic account. `sub_entries` and `sponsored` set how much of its lumen
/// balance the network holds back as reserve.
fn account(env: &Env, seed: u8, lumens: i64, sub_entries: u32, sponsored: u32) -> Address {
    let id = account_id(seed);
    add_entry(
        env,
        xdr::LedgerKey::Account(xdr::LedgerKeyAccount {
            account_id: id.clone(),
        }),
        xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: id,
            balance: lumens,
            flags: 0,
            home_domain: Default::default(),
            inflation_dest: None,
            num_sub_entries: sub_entries,
            seq_num: xdr::SequenceNumber(0),
            thresholds: xdr::Thresholds([0, 1, 1, 1]),
            signers: xdr::VecM::default(),
            ext: xdr::AccountEntryExt::V1(xdr::AccountEntryExtensionV1 {
                liabilities: xdr::Liabilities {
                    buying: 0,
                    selling: 0,
                },
                ext: xdr::AccountEntryExtensionV1Ext::V2(xdr::AccountEntryExtensionV2 {
                    num_sponsored: sponsored,
                    num_sponsoring: 0,
                    signer_sponsoring_i_ds: xdr::VecM::default(),
                    ext: xdr::AccountEntryExtensionV2Ext::V0,
                }),
            }),
        }),
    );
    Address::try_from_val(env, &xdr::ScAddress::Account(account_id(seed))).unwrap()
}

fn trustline(env: &Env, seed: u8, asset: &xdr::Asset, flags: u32) {
    let asset = match asset.clone() {
        xdr::Asset::Native => unreachable!(),
        xdr::Asset::CreditAlphanum4(a) => xdr::TrustLineAsset::CreditAlphanum4(a),
        xdr::Asset::CreditAlphanum12(a) => xdr::TrustLineAsset::CreditAlphanum12(a),
    };
    add_entry(
        env,
        xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine {
            account_id: account_id(seed),
            asset: asset.clone(),
        }),
        xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
            account_id: account_id(seed),
            asset,
            balance: 0,
            limit: i64::MAX,
            flags,
            ext: xdr::TrustLineEntryExt::V0,
        }),
    );
}

fn asset_contract(env: &Env, asset: &xdr::Asset) -> Address {
    let serialized = Bytes::from_slice(env, &asset.to_xdr(Limits::none()).unwrap());
    env.deployer().with_stellar_asset(serialized).deploy()
}

fn links(env: &Env, n: u32) -> Vec<Bytes> {
    let mut out = Vec::new(env);
    for i in 0..n {
        out.push_back(Bytes::from_slice(env, &[i as u8 + 1; 64]));
    }
    out
}

const DEPOSIT: u8 = 7;
const AUTHORIZED: u32 = xdr::TrustLineFlags::AuthorizedFlag as u32;

struct World {
    env: Env,
    deposit: Address,
    wallet: Address,
    dollars: Address,
    dollar_asset: xdr::Asset,
    lumens: Address,
    forwarder: Address,
}

impl World {
    /// A fully sponsored deposit account with a dollar trustline, the way the
    /// setup transaction leaves it, and a forwarder bound to one wallet.
    fn new() -> Self {
        let env = env();
        env.mock_all_auths();
        let deposit = account(&env, DEPOSIT, 0, 3, 5);
        let wallet = Address::generate(&env);

        let sac = env.register_stellar_asset_contract_v2(Address::generate(&env));
        let dollars = sac.address();
        let dollar_asset = sac.asset();
        trustline(&env, DEPOSIT, &dollar_asset, AUTHORIZED);
        let lumens = asset_contract(&env, &xdr::Asset::Native);

        let forwarder = env.register(
            Forwarder,
            (
                deposit.clone(),
                wallet.clone(),
                vec![&env, dollars.clone(), lumens.clone()],
                links(&env, 4),
            ),
        );
        World {
            env,
            deposit,
            wallet,
            dollars,
            dollar_asset,
            lumens,
            forwarder,
        }
    }

    fn client(&self) -> ForwarderClient<'_> {
        ForwarderClient::new(&self.env, &self.forwarder)
    }

    fn pay_dollars(&self, amount: i128) {
        StellarAssetClient::new(&self.env, &self.dollars).mint(&self.deposit, &amount);
    }

    /// Stands in for a pre-authorized link landing: the account approves the forwarder.
    fn arm(&self, asset: &Address, live_for: u32) {
        let until = self.env.ledger().sequence() + live_for;
        TokenClient::new(&self.env, asset).approve(
            &self.deposit,
            &self.forwarder,
            &i128::MAX,
            &until,
        );
    }

    /// From here on nothing is signed by anyone.
    fn drop_all_signatures(&self) {
        self.env.set_auths(&[]);
    }

    fn balance(&self, asset: &Address, who: &Address) -> i128 {
        TokenClient::new(&self.env, asset).balance(who)
    }
}

fn construct(
    env: &Env,
    deposit: &Address,
    destination: &Address,
    assets: Vec<Address>,
    links: Vec<Bytes>,
) -> Address {
    env.register(
        Forwarder,
        (deposit.clone(), destination.clone(), assets, links),
    )
}

// ---- the sweep ----

#[test]
fn sweep_delivers_an_issued_asset_to_the_wallet() {
    let w = World::new();
    w.pay_dollars(250_000_000);
    w.arm(&w.dollars, 1_000);
    w.drop_all_signatures();

    w.client().sweep(&w.dollars, &250_000_000);

    assert_eq!(w.balance(&w.dollars, &w.deposit), 0);
    assert_eq!(w.balance(&w.dollars, &w.wallet), 250_000_000);
    assert_eq!(w.balance(&w.dollars, &w.forwarder), 0);
}

#[test]
fn sweep_needs_no_signature_from_anyone() {
    let w = World::new();
    w.pay_dollars(10);
    w.arm(&w.dollars, 1_000);
    w.drop_all_signatures();

    w.client().sweep(&w.dollars, &10);

    assert_eq!(w.env.auths(), std::vec![]);
    assert_eq!(w.balance(&w.dollars, &w.wallet), 10);
}

#[test]
fn sweep_can_be_partial_and_repeated() {
    let w = World::new();
    w.pay_dollars(100);
    w.arm(&w.dollars, 1_000);
    w.drop_all_signatures();

    w.client().sweep(&w.dollars, &30);
    w.client().sweep(&w.dollars, &70);

    assert_eq!(w.balance(&w.dollars, &w.wallet), 100);
    assert_eq!(w.balance(&w.dollars, &w.deposit), 0);
}

#[test]
fn sweep_empties_a_fully_sponsored_lumen_balance() {
    let w = World::new();
    account(&w.env, DEPOSIT, 400_000_000, 3, 5);
    w.arm(&w.lumens, 1_000);
    w.drop_all_signatures();

    w.client().sweep(&w.lumens, &400_000_000);

    assert_eq!(w.balance(&w.lumens, &w.deposit), 0);
    assert_eq!(w.balance(&w.lumens, &w.wallet), 400_000_000);
}

#[test]
fn sweep_of_lumens_cannot_take_the_reserve_the_account_owes_itself() {
    // The sponsor has walked away: the account now carries four reserves.
    let w = World::new();
    let reserve = 4 * BASE_RESERVE as i128;
    account(&w.env, DEPOSIT, 400_000_000, 2, 0);
    w.arm(&w.lumens, 1_000);
    w.drop_all_signatures();

    assert!(w.client().try_sweep(&w.lumens, &400_000_000).is_err());
    assert!(w
        .client()
        .try_sweep(&w.lumens, &(400_000_000 - reserve + 1))
        .is_err());
    w.client().sweep(&w.lumens, &(400_000_000 - reserve));

    assert_eq!(w.balance(&w.lumens, &w.wallet), 400_000_000 - reserve);
}

#[test]
fn sweep_rejects_zero_and_negative_amounts() {
    let w = World::new();
    w.pay_dollars(10);
    w.arm(&w.dollars, 1_000);

    assert_eq!(
        w.client().try_sweep(&w.dollars, &0),
        Err(Ok(Error::AmountNotPositive))
    );
    assert_eq!(
        w.client().try_sweep(&w.dollars, &-5),
        Err(Ok(Error::AmountNotPositive))
    );
    assert_eq!(w.balance(&w.dollars, &w.deposit), 10);
}

#[test]
fn sweep_rejects_an_asset_that_was_not_enrolled() {
    let w = World::new();
    let other = w
        .env
        .register_stellar_asset_contract_v2(Address::generate(&w.env));
    trustline(&w.env, DEPOSIT, &other.asset(), AUTHORIZED);
    StellarAssetClient::new(&w.env, &other.address()).mint(&w.deposit, &50);
    w.arm(&other.address(), 1_000);

    assert_eq!(
        w.client().try_sweep(&other.address(), &50),
        Err(Ok(Error::AssetNotEnrolled))
    );
    assert_eq!(w.balance(&other.address(), &w.deposit), 50);
}

#[contract]
struct Decoy;

#[contractimpl]
impl Decoy {
    pub fn name(env: Env) -> String {
        String::from_str(&env, "native")
    }
    pub fn transfer_from(
        _env: Env,
        _spender: Address,
        _from: Address,
        _to: Address,
        _amount: i128,
    ) {
    }
}

#[test]
fn sweep_never_calls_a_contract_that_is_not_an_enrolled_asset() {
    let w = World::new();
    let decoy = w.env.register(Decoy, ());

    assert_eq!(
        w.client().try_sweep(&decoy, &1),
        Err(Ok(Error::AssetNotEnrolled))
    );
}

#[test]
fn sweep_fails_when_the_account_never_approved() {
    let w = World::new();
    w.pay_dollars(10);
    w.drop_all_signatures();

    assert!(w.client().try_sweep(&w.dollars, &10).is_err());
    assert_eq!(w.balance(&w.dollars, &w.deposit), 10);
}

#[test]
fn sweep_fails_once_the_approval_has_lapsed_and_works_again_after_renewal() {
    let w = World::new();
    w.pay_dollars(10);
    w.arm(&w.dollars, 100);

    w.env.ledger().with_mut(|l| l.sequence_number += 101);
    assert!(w.client().try_sweep(&w.dollars, &10).is_err());
    assert_eq!(w.balance(&w.dollars, &w.deposit), 10);

    w.arm(&w.dollars, 100);
    w.drop_all_signatures();
    w.client().sweep(&w.dollars, &10);
    assert_eq!(w.balance(&w.dollars, &w.wallet), 10);
}

#[test]
fn sweep_cannot_move_more_than_the_account_holds() {
    let w = World::new();
    w.pay_dollars(10);
    w.arm(&w.dollars, 1_000);

    assert!(w.client().try_sweep(&w.dollars, &11).is_err());
    assert_eq!(w.balance(&w.dollars, &w.deposit), 10);
    assert_eq!(w.balance(&w.dollars, &w.wallet), 0);
}

#[test]
fn sweep_fails_safely_when_the_issuer_has_frozen_the_trustline() {
    let w = World::new();
    w.pay_dollars(10);
    w.arm(&w.dollars, 1_000);
    add_frozen_balance(&w, 10);

    assert!(w.client().try_sweep(&w.dollars, &10).is_err());
    assert_eq!(w.balance(&w.dollars, &w.wallet), 0);
}

fn add_frozen_balance(w: &World, balance: i64) {
    let asset = match w.dollar_asset.clone() {
        xdr::Asset::CreditAlphanum4(a) => xdr::TrustLineAsset::CreditAlphanum4(a),
        _ => unreachable!(),
    };
    add_entry(
        &w.env,
        xdr::LedgerKey::Trustline(xdr::LedgerKeyTrustLine {
            account_id: account_id(DEPOSIT),
            asset: asset.clone(),
        }),
        xdr::LedgerEntryData::Trustline(xdr::TrustLineEntry {
            account_id: account_id(DEPOSIT),
            asset,
            balance,
            limit: i64::MAX,
            flags: 0,
            ext: xdr::TrustLineEntryExt::V0,
        }),
    );
}

#[test]
fn sweep_announces_what_moved() {
    let w = World::new();
    w.pay_dollars(42);
    w.arm(&w.dollars, 1_000);

    w.client().sweep(&w.dollars, &42);

    let expected = Swept {
        asset: w.dollars.clone(),
        amount: 42,
    };
    let ours = w.env.events().all().filter_by_contract(&w.forwarder);
    assert_eq!(ours, std::vec![expected.to_xdr(&w.env, &w.forwarder)]);
}

#[test]
fn every_sweep_lands_in_the_wallet_and_nothing_is_created_or_lost() {
    let w = World::new();
    let stranger = Address::generate(&w.env);
    w.arm(&w.dollars, 100_000);

    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };
    let mut paid_in: i128 = 0;
    for _ in 0..300 {
        if next() % 3 != 0 {
            let amount = (next() % 5_000_000) as i128 + 1;
            w.pay_dollars(amount);
            paid_in += amount;
        } else {
            let held = w.balance(&w.dollars, &w.deposit);
            let amount = (next() % 6_000_000) as i128 - 500_000;
            let result = w.client().try_sweep(&w.dollars, &amount);
            assert_eq!(result.is_ok(), amount > 0 && amount <= held);
        }
        let held = w.balance(&w.dollars, &w.deposit);
        let delivered = w.balance(&w.dollars, &w.wallet);
        assert_eq!(held + delivered, paid_in);
        assert_eq!(w.balance(&w.dollars, &w.forwarder), 0);
        assert_eq!(w.balance(&w.dollars, &stranger), 0);
    }
}

// ---- what the forwarder is bound to ----

#[test]
fn config_and_links_read_back_exactly_as_deployed() {
    let w = World::new();

    assert_eq!(
        w.client().config(),
        Config {
            deposit: w.deposit.clone(),
            destination: w.wallet.clone(),
            assets: vec![&w.env, w.dollars.clone(), w.lumens.clone()],
            links: 4,
        }
    );
    for (i, link) in links(&w.env, 4).iter().enumerate() {
        assert_eq!(w.client().link(&(i as u32)), link);
    }
    assert_eq!(w.client().try_link(&4), Err(Ok(Error::NoSuchLink)));
}

#[test]
fn deployment_announces_the_binding() {
    let w = World::new();
    let expected = Opened {
        deposit: w.deposit.clone(),
        destination: w.wallet.clone(),
        links: 4,
    };
    let ours = w.env.events().all().filter_by_contract(&w.forwarder);
    assert_eq!(ours, std::vec![expected.to_xdr(&w.env, &w.forwarder)]);
}

#[test]
fn links_stay_readable_for_the_longest_life_the_network_allows() {
    let w = World::new();
    w.env
        .ledger()
        .with_mut(|l| l.sequence_number += MAX_TTL - 1);
    assert_eq!(w.client().link(&3), links(&w.env, 4).get(3).unwrap());
}

fn try_construct(
    w: &World,
    deposit: &Address,
    destination: &Address,
    assets: Vec<Address>,
    links: Vec<Bytes>,
) -> bool {
    let (env, deposit, destination) = (w.env.clone(), deposit.clone(), destination.clone());
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        construct(&env, &deposit, &destination, assets, links)
    }))
    .is_ok()
}

#[test]
fn deployment_accepts_the_shape_the_other_tests_reject_pieces_of() {
    let w = World::new();
    assert!(try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        vec![&w.env, w.dollars.clone()],
        links(&w.env, MAX_LINKS),
    ));
}

#[test]
fn deployment_rejects_a_contract_as_the_deposit_account() {
    let w = World::new();
    let contract = Address::generate(&w.env);
    assert!(!try_construct(
        &w,
        &contract,
        &w.wallet,
        vec![&w.env, w.dollars.clone()],
        links(&w.env, 1),
    ));
}

#[test]
fn deployment_rejects_a_classic_account_as_the_destination() {
    let w = World::new();
    let other = account(&w.env, 9, 0, 0, 0);
    assert!(!try_construct(
        &w,
        &w.deposit,
        &other,
        vec![&w.env, w.dollars.clone()],
        links(&w.env, 1),
    ));
}

#[test]
fn deployment_rejects_itself_as_the_destination() {
    let w = World::new();
    let at = Address::generate(&w.env);
    let (env, deposit, dollars) = (w.env.clone(), w.deposit.clone(), w.dollars.clone());
    let at2 = at.clone();
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        env.register_at(
            &at2,
            Forwarder,
            (deposit, at2.clone(), vec![&env, dollars], links(&env, 1)),
        )
    }));
    assert!(result.is_err());
}

#[test]
fn deployment_rejects_an_empty_or_repeated_asset_list() {
    let w = World::new();
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        Vec::new(&w.env),
        links(&w.env, 1)
    ));
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        vec![
            &w.env,
            w.dollars.clone(),
            w.lumens.clone(),
            w.dollars.clone()
        ],
        links(&w.env, 1),
    ));
}

#[test]
fn deployment_rejects_a_token_that_is_not_a_stellar_asset_contract() {
    let w = World::new();
    let decoy = w.env.register(Decoy, ());
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        vec![&w.env, decoy],
        links(&w.env, 1),
    ));
}

#[test]
fn deployment_rejects_an_asset_the_deposit_account_itself_issues() {
    let w = World::new();
    let own = asset_contract(
        &w.env,
        &xdr::Asset::CreditAlphanum4(xdr::AlphaNum4 {
            asset_code: xdr::AssetCode4(*b"MINE"),
            issuer: account_id(DEPOSIT),
        }),
    );
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        vec![&w.env, own],
        links(&w.env, 1),
    ));
}

#[test]
fn deployment_rejects_no_links_and_more_links_than_an_account_can_hold() {
    let w = World::new();
    let assets = vec![&w.env, w.dollars.clone()];
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        assets.clone(),
        Vec::new(&w.env)
    ));
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        assets,
        links(&w.env, MAX_LINKS + 1),
    ));
}

#[test]
fn deployment_rejects_an_empty_or_oversized_link() {
    let w = World::new();
    let assets = vec![&w.env, w.dollars.clone()];
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        assets.clone(),
        vec![&w.env, Bytes::new(&w.env)],
    ));
    let big = Bytes::from_slice(&w.env, &std::vec![1u8; MAX_LINK_BYTES as usize + 1]);
    assert!(!try_construct(
        &w,
        &w.deposit,
        &w.wallet,
        assets,
        vec![&w.env, big],
    ));
}
