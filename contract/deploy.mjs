import { readFileSync } from "node:fs";
import { createPublicClient, createWalletClient, encodeDeployData, getAddress, http } from "viem";

export function contractFile(path) {
  return readFileSync(new URL(path, import.meta.url), "utf8").trim();
}

export function entryPointArtifact() {
  return JSON.parse(contractFile("./node_modules/@account-abstraction/contracts/artifacts/EntryPoint.json"));
}

export async function verifyEntryPoint(publicClient, address, abi) {
  const code = await publicClient.getBytecode({ address });
  if (!code || code === "0x") throw new Error("EntryPoint has no deployed code.");

  const senderCreator = await publicClient.readContract({ address, abi, functionName: "senderCreator" });
  const creatorCode = await publicClient.getBytecode({ address: senderCreator });
  if (!creatorCode || creatorCode === "0x") throw new Error("EntryPoint's SenderCreator has no deployed code.");
  return senderCreator;
}

export async function deploy({ publicClient, walletClient }, artifact, args = []) {
  const accounts = await walletClient.getAddresses();
  const configured = process.env.DEPLOYER_ADDRESS;
  if (!configured && accounts.length !== 1) {
    throw new Error("Set DEPLOYER_ADDRESS to a funded, unlocked account on the local RPC.");
  }
  const account = configured ? getAddress(configured) : accounts[0];
  if (!accounts.some((address) => address.toLowerCase() === account.toLowerCase())) {
    throw new Error("DEPLOYER_ADDRESS is not managed by the local RPC.");
  }

  const data = encodeDeployData({ ...artifact, args });
  const gas = await publicClient.estimateGas({ account, data });
  const gasPrice = await publicClient.getGasPrice();
  const hash = await walletClient.sendTransaction({
    account,
    chain: null,
    data,
    gas,
    gasPrice,
    type: "legacy",
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (receipt.status !== "success" || !receipt.contractAddress) throw new Error("Deployment failed.");
  return { address: receipt.contractAddress, hash };
}

export async function run(main) {
  try {
    const rpcURL = new URL(process.env.BSC_RPC_URL ?? "http://127.0.0.1:8545");
    if (
      !["http:", "https:"].includes(rpcURL.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(rpcURL.hostname) ||
      rpcURL.username || rpcURL.password
    ) {
      throw new Error("BSC_RPC_URL must be a loopback HTTP(S) endpoint without credentials.");
    }
    const transport = http(rpcURL.href);
    const { address, hash } = await main({
      publicClient: createPublicClient({ transport }),
      walletClient: createWalletClient({ transport }),
    });
    console.error(`Deployment transaction ${hash}`);
    console.log(address);
  } catch (error) {
    console.error(error.shortMessage ?? error.message);
    process.exitCode = 1;
  }
}
