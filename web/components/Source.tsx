/** The forwarder's one state-changing function, as it is in contracts/forwarder/src/lib.rs. */
export function Source() {
  return (
    <div className="source">
      <div className="source-note">
        <h3>The whole of what the forwarder can do</h3>
        <p>
          It has no owner, no upgrade path and no function that takes an address to pay. The destination is fixed when it is deployed,
          and the deposit account only ever approves this one contract.
        </p>
        <p>
          A wrong asset is refused before any token contract is called. If the approval has lapsed, the token contract itself refuses
          and nothing moves.
        </p>
      </div>
      <pre className="source-code mono" aria-label="The sweep function">
        <code>
          <span className="c-dim">{"// anyone may call this\n"}</span>
          {"pub fn sweep(env: Env, asset: Address, amount: i128) -> Result<(), Error> {\n"}
          {"    if amount <= 0 {\n        return Err(Error::AmountNotPositive);\n    }\n"}
          {"    let config = Self::config(env.clone());\n"}
          {"    if !config.assets.contains(&asset) {\n        return Err(Error::AssetNotEnrolled);\n    }\n\n"}
          {"    token::TokenClient::new(&env, &asset).transfer_from(\n"}
          {"        &env.current_contract_address(),\n"}
          <span className="c-mark">{"        &config.deposit,      // from: the keyless account"}</span>
          <span className="c-mark">{"        &config.destination,  // to: the wallet, set once"}</span>
          {"        &amount,\n    );\n    ...\n}"}
        </code>
      </pre>
    </div>
  );
}
