import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  bytesToHex, createPublicClient, createWalletClient, formatEther,
  getAddress, http, isAddressEqual, parseEther,
} from "viem";
import { createBundlerClient } from "viem/account-abstraction";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";
import { generatePQSigner } from "./pq.mjs";
import {
  buildCreationUserOperation, buildTransferUserOperation, estimateAndSignUserOperation, submitUserOperation,
} from "./user-operation.mjs";

const GAS_RESERVE = parseEther("0.02");
const TRANSFER_AMOUNT = parseEther("0.001");

function localTransport(value, variable) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.username || url.password
  ) throw new Error(`${variable} must be a loopback HTTP(S) RPC URL without credentials.`);
  return http(url.href);
}

function requiredAddress(variable) {
  const value = process.env[variable];
  if (!value) throw new Error(`Set ${variable} before running the demo.`);
  return getAddress(value);
}

function readJson(path) {
  return JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
}

function predictAccountAddress(chain, factory, factoryAbi, factoryArgs) {
  return chain.readContract({
    address: factory, abi: factoryAbi, functionName: "getAddress", args: factoryArgs,
  });
}

async function fundPredictedAccount({ chain, wallet, funder, sender, amount, gasPrice }) {
  const existingCode = await chain.getBytecode({ address: sender });
  if (existingCode && existingCode !== "0x") throw new Error("The predicted wallet is already deployed.");

  const balanceBeforeFunding = await chain.getBalance({ address: sender });
  const hash = await wallet.sendTransaction({
    account: funder, chain: null, to: sender, value: amount, gasPrice, type: "legacy",
  });
  const receipt = await chain.waitForTransactionReceipt({ hash });
  const [fundedBalance, fundedCode] = await Promise.all([
    chain.getBalance({ address: sender }),
    chain.getBytecode({ address: sender }),
  ]);
  if (
    receipt.status !== "success" ||
    fundedBalance - balanceBeforeFunding !== amount ||
    (fundedCode && fundedCode !== "0x")
  ) {
    throw new Error("Funding the undeployed wallet was not confirmed.");
  }
  return hash;
}

async function run(algorithm, signer) {
  const entryPoint = requiredAddress("ENTRY_POINT_ADDRESS");
  const factory = requiredAddress("FACTORY_ADDRESS");
  const chainTransport = localTransport(process.env.BSC_RPC_URL ?? "http://127.0.0.1:8545", "BSC_RPC_URL");
  const chain = createPublicClient({ transport: chainTransport });
  const wallet = createWalletClient({ transport: chainTransport });
  const bundler = createBundlerClient({
    transport: localTransport(process.env.BUNDLER_RPC_URL ?? "http://127.0.0.1:3001/rpc", "BUNDLER_RPC_URL"),
  });
  const abi = readJson("../contract/node_modules/@account-abstraction/contracts/artifacts/EntryPoint.json").abi;
  const factoryAbi = readJson("../contract/build/PQAccountFactory_sol_PQAccountFactory.abi");
  const accountAbi = readJson("../contract/build/PQAccount_sol_PQAccount.abi");

  const [entryPoints, chainId, bundlerChainId, boundEntryPoint, accounts, gasPrice] = await Promise.all([
    bundler.getSupportedEntryPoints(),
    chain.getChainId(),
    bundler.getChainId(),
    chain.readContract({ address: factory, abi: factoryAbi, functionName: "entryPoint" }),
    wallet.getAddresses(),
    chain.getGasPrice(),
  ]);
  if (chainId !== bundlerChainId || !entryPoints.some((address) => isAddressEqual(address, entryPoint))) {
    throw new Error("The bundler does not serve this chain and EntryPoint.");
  }
  if (!isAddressEqual(boundEntryPoint, entryPoint)) throw new Error("The factory uses a different EntryPoint.");
  const configuredFunder = process.env.FUNDER_ADDRESS;
  if (!configuredFunder && accounts.length !== 1) throw new Error("Set FUNDER_ADDRESS to a funded, unlocked RPC account.");
  const funder = configuredFunder ? getAddress(configuredFunder) : accounts[0];
  if (!accounts.some((address) => isAddressEqual(address, funder))) throw new Error("FUNDER_ADDRESS is not managed by the BSC RPC.");

  const salt = bytesToHex(randomBytes(32));
  const factoryArgs = [signer.id, signer.ownerKeyHash, salt];
  const sender = await predictAccountAddress(chain, factory, factoryAbi, factoryArgs);
  const getNonce = () => chain.readContract({ address: entryPoint, abi, functionName: "getNonce", args: [sender, 0n] });
  const baseOperation = { sender, maxFeePerGas: gasPrice, maxPriorityFeePerGas: gasPrice };
  const operationContext = { chain, bundler, entryPoint, abi, signer };

  console.log(`Scheme ${algorithm}`);
  console.log(`Predicted wallet ${sender}`);
  const fundingAmount = GAS_RESERVE + TRANSFER_AMOUNT;
  const fundingTx = await fundPredictedAccount({
    chain, wallet, funder, sender, amount: fundingAmount, gasPrice,
  });
  console.log(`Funded undeployed wallet ${sender} with ${formatEther(fundingAmount)} BNB in ${fundingTx} (code = 0x)`);

  const creationOperation = buildCreationUserOperation(
    { ...baseOperation, nonce: await getNonce() },
    { factory, factoryAbi, factoryArgs, accountAbi },
  );
  const signedCreation = await estimateAndSignUserOperation(operationContext, creationOperation);
  const created = await submitUserOperation(operationContext, signedCreation);
  const deployed = created.events.find((event) => event.eventName === "AccountDeployed");
  if (!deployed || !isAddressEqual(deployed.args.sender, sender) || !isAddressEqual(deployed.args.factory, factory)) {
    throw new Error("Expected AccountDeployed event not found.");
  }
  const accountCode = await chain.getBytecode({ address: sender });
  if (!accountCode || accountCode === "0x" || await getNonce() !== 1n) throw new Error("Wallet creation was not confirmed.");
  console.log(`Created ${sender} in ${created.receipt.transactionHash} (UserOperation ${created.hash}, ${created.encodedBytes} bytes)`);

  const recipient = privateKeyToAddress(generatePrivateKey());
  const before = await chain.getBalance({ address: recipient });
  const transferOperation = buildTransferUserOperation(
    { ...baseOperation, nonce: await getNonce() },
    { accountAbi, recipient, amount: TRANSFER_AMOUNT },
  );
  const signedTransfer = await estimateAndSignUserOperation(operationContext, transferOperation);
  const sent = await submitUserOperation(operationContext, signedTransfer);
  const after = await chain.getBalance({ address: recipient });
  if (after - before !== TRANSFER_AMOUNT || await getNonce() !== 2n) throw new Error("Transfer was not confirmed.");
  console.log(`Sent ${formatEther(after - before)} BNB to ${recipient} in ${sent.receipt.transactionHash} (UserOperation ${sent.hash}, ${sent.encodedBytes} bytes)`);
}

try {
  const algorithm = process.argv[2] ?? "ml-dsa-44";
  const signer = generatePQSigner(algorithm);
  try {
    await run(algorithm, signer);
  } finally {
    signer.close();
  }
} catch (error) {
  console.error((error.shortMessage ?? error.message).replace(/0x[0-9a-f]{65,}/gi, "[hex data]"));
  process.exitCode = 1;
}
