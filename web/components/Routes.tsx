interface Route {
  name: string;
  source: { label: string; href: string };
  how: string;
  key: string;
  catch: string;
}

const ROUTES: Route[] = [
  {
    name: "A relay someone operates",
    source: { label: "Rozo, beta", href: "https://docs.rozo.ai/integration/api-doc/bridge-api/stellar-exchange-deposits-withdrawals" },
    how: "The operator derives a G address for your wallet and forwards what arrives there.",
    key: "The operator",
    catch: "USDC only, 0.1% of each deposit, switched on app by app.",
  },
  {
    name: "A relay account inside the wallet",
    source: { label: "Manatee Wallet, beta", href: "https://github.com/lightsail-network/manatee-wallet" },
    how: "The wallet derives a second key from your passkey and forwards with it.",
    key: "You, through that wallet",
    catch: "The relay account has a working key, and only that wallet can drive it.",
  },
  {
    name: "A change to the protocol",
    source: { label: "CAP-72, draft", href: "https://github.com/stellar/stellar-protocol/discussions/1763" },
    how: "Let a contract wallet be the signer for a G account.",
    key: "Your wallet",
    catch: "No protocol version is set for it.",
  },
  {
    name: "A single allowance, then no key",
    source: { label: "Nido, issue 165", href: "https://github.com/nidohq/nido/issues/165" },
    how: "A burner G account approves one pull into your wallet, and its key is thrown away.",
    key: "Nobody",
    catch: "An approval expires, about 180 days in that proposal, and nothing can renew it.",
  },
];

const SOURCES = [
  {
    label: "Stellar docs: payments cannot have a contract as destination",
    href: "https://developers.stellar.org/docs/build/guides/transactions/send-and-receive-payments",
  },
  {
    label: "1,830 withdrawals from three exchange hot wallets, all classic operations",
    href: "https://gist.github.com/kalepail/b6e32142ee8a12291008dfc2f94a4f6f",
  },
];

export function Routes({ lifetime }: { lifetime: string }) {
  return (
    <div className="routes">
      <h3>The ways around it</h3>
      <div className="routes-table" role="table">
        <div role="row" className="routes-head">
          <span role="columnheader">Route</span>
          <span role="columnheader">How the money gets through</span>
          <span role="columnheader">Who holds a key to it</span>
          <span role="columnheader">The catch</span>
        </div>
        {ROUTES.map((route) => (
          <div role="row" key={route.name}>
            <strong role="cell">
              {route.name}
              <a href={route.source.href} target="_blank" rel="noreferrer">
                {route.source.label}
              </a>
            </strong>
            <span role="cell">{route.how}</span>
            <span role="cell">{route.key}</span>
            <span role="cell">{route.catch}</span>
          </div>
        ))}
        <div role="row" className="routes-ours">
          <strong role="cell">
            Letterbox
            <a href="#schedule">the allowance idea, with its renewals signed in advance</a>
          </strong>
          <span role="cell">A G account whose every future transaction was fixed before its key was switched off.</span>
          <span role="cell">Nobody</span>
          <span role="cell">It still ends, on a date you can read: {lifetime}. See the limits.</span>
        </div>
      </div>
      <p className="sources">
        <span>Sources</span>
        {SOURCES.map((s) => (
          <a key={s.href} href={s.href} target="_blank" rel="noreferrer">
            {s.label}
          </a>
        ))}
      </p>
    </div>
  );
}
