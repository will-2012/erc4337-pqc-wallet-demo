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

## Deploy EntryPoint

```sh
ENTRY_POINT_ADDRESS=$(node contract/deploy-entrypoint.mjs)
printf '%s\n' "$ENTRY_POINT_ADDRESS"
```

The script uses the official EntryPoint v0.8 artifact and deploys it at a fresh address. The bundler must recognize that address as v0.8. To reuse an existing v0.8 deployment, set `ENTRY_POINT_ADDRESS` to its address. [EntryPoint v0.8 release](https://github.com/eth-infinitism/account-abstraction/releases/tag/v0.8.0)

## Deploy PQAccountFactory

```sh
FACTORY_ADDRESS=$(ENTRY_POINT_ADDRESS="$ENTRY_POINT_ADDRESS" node contract/deploy-factory.mjs)
printf '%s\n' "$FACTORY_ADDRESS"
```

Continue with the [wallet demo](../wallet/README.md) in the same shell, or set both variables to the printed addresses in a new shell.
