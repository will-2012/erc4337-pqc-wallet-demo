# Contract deployment

Run from the repository root. The BSC RPC must use a loopback address. The node signs deployment transactions with a funded, unlocked account.

- `BSC_RPC_URL` defaults to `http://127.0.0.1:8545`.
- If the node lists multiple accounts, set `DEPLOYER_ADDRESS` to select one.

Each script prints the contract address to stdout and the transaction hash to stderr.

## Compile the account and factory

```sh
npm ci --prefix contract
npm run compile --prefix contract
```

## Deploy EntryPoint if needed

If the target network already has an EntryPoint v0.8 supported by your bundler, set `ENTRY_POINT_ADDRESS` to its address and continue to [Deploy PQAccountFactory](#deploy-pqaccountfactory).

Otherwise, deploy the official artifact and configure the bundler to recognize the new address as v0.8. [EntryPoint v0.8 release](https://github.com/eth-infinitism/account-abstraction/releases/tag/v0.8.0)

```sh
ENTRY_POINT_ADDRESS=$(node contract/deploy-entrypoint.mjs)
printf '%s\n' "$ENTRY_POINT_ADDRESS"
```

## Deploy PQAccountFactory

```sh
FACTORY_ADDRESS=$(ENTRY_POINT_ADDRESS="$ENTRY_POINT_ADDRESS" node contract/deploy-factory.mjs)
printf '%s\n' "$FACTORY_ADDRESS"
```

Continue with the [wallet demo](../wallet/README.md) in the same shell, or set both variables to the printed addresses in a new shell.
