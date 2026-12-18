# Storage v1: a file on Robinhood Chain, encrypted in your browser

Priors stores a file on Robinhood Chain (chain 4663) as transaction data and reads it back from chain data alone. One
implementation does it everywhere: `sdk/store.mjs` (Go mode's Storage tab loads it as `/store-core.mjs`; `@priors/mcp`
ships it as `src/store.mjs`, byte for byte; the gas gate takes its constants). It was proven on a fork of 4663 before it
was built, and `scripts/test-store-fork.mjs` runs it there.

## The format (v1)

- **The SINK.** Every chunk and every manifest is a call to `0x1Ca6D50fc9835c8DdD53c99Fd336aab2AD5AA962`, the address
  `keccak256("priors-store/v1 sink")` ends with. Nobody holds its key, and it has no code, so a call to it runs nothing.
  A call to the sender's own address would not do: an account with an EIP-7702 delegation runs code on a self-send.
- **Chunks.** The stored bytes (the ciphertext, for an encrypted file) are cut into chunks. From a wallet, each chunk is
  one transaction to the SINK, up to 94,000 bytes. From a Go mode account, each chunk is one user operation,
  `execute(SINK, 0, chunk)`, of at most 11,500 bytes, inside the bundler's EntryPoint v0.7 bundle.
- **The manifest.** The last call carries UTF-8 JSON: `{"priors-store": 1, stored: {size, sha256, encoding: "calldata",
  to: SINK}, chunks: [[tx hash, block, index, length(, operation nonce)], …], prev?, enc?}`. A file exists once its
  manifest is mined. `prev` is the place `[tx hash, block, index(, nonce)]` of the same account's previous manifest, so
  an account's files can be walked from its newest.
- **Encryption** (the default; Go mode has no other way). A fresh 256-bit file key encrypts the file with AES-256-GCM.
  The file's name, plaintext size and plaintext sha256 are sealed under the same key (`enc.meta`): an encrypted manifest
  names nothing in clear. The file key is wrapped one of two ways:
  - `ecies-secp256k1-hkdf-sha256-aes-256-gcm/aes-256-gcm`: to a secp256k1 public key (an agent's own wallet), by an
    ephemeral ECDH, HKDF-SHA256 salted with the compressed ephemeral key (info `priors-store/v1 key-wrap`), AES-256-GCM;
  - `eip712-sig-hkdf-sha256-aes-256-gcm/aes-256-gcm`: under a key derived by HKDF-SHA256 (a fresh 16-byte salt a file,
    info `priors-store/v1 sig-wrap`) from the account's signature of a fixed EIP-712 message (domain `Priors storage`,
    version 1, chain 4663; type `StorageKey { string purpose, address account }`). Browser wallets do no ECDH; Go mode's
    account signs the same bytes each time (RFC 6979), and the page signs twice and compares before it uses one.
- **The pointer.** For an account that owns an agent, the newest manifest's place goes in that agent's ERC-8004
  metadata under `priors-store` (the lowest agent id the account owns): `0x01 | block (8 bytes) | index (4) | tx hash
  (32) | operation nonce (32, Go mode)`, at most 128 bytes. Without an agent, the list is the browser's own. An agent's
  own wallet writes the same pointer with `PRIORS_STORE_POINTER=on` (below, "An agent's own wallet").

## Reading back

`readFile` reads the manifest and each chunk **by block and index** (`eth_getTransactionByBlockNumberAndIndex`: block
bodies, which every full node keeps) and falls back to the hash (`eth_getTransactionByHash`, then checking the block and
index) where a node serves only that, as the app's `/rpc` does. Each chunk must be the transaction the manifest names
(its hash), sent by the manifest's sender, to where the manifest went, and of the length it says; in a bundle, the
operation must be the manifest sender's (and nonce's) `execute` to the SINK with no value, and the bundle must have
succeeded. The stored bytes must match the manifest's sha256, and an encrypted file its sealed sha256 and size. The
reader trusts its node for the transactions' fields; an encrypted file's content is authenticated by its key.

## Limits

- **Go mode (sponsored).** One chunk of at most 11,500 bytes an operation keeps the account's call under the gas gate's
  global call-data cap (24,576 hex characters, checked before any rule). The gate (`STORE_GAS`) sponsors only a call to
  the SINK with no value, and the pointer's `setMetadata` on the account's own agent, each alone; each is a store
  operation, 10 a user a day and 500 for everyone, counted apart from the day's other operations. A file is its chunks +
  1 manifest + 1 pointer, so a v1 file is at most 8 chunks: **88 KB**. The page asks the gate how many store operations
  are left (`priors_storeLeft`) before the first chunk and refuses a file that would not fit, so no chunk is left
  without its manifest.
- **Go mode's call gas.** Each chunk and the manifest go, as every Go mode operation does, at a preVerificationGas and
  fees of 0 (Alchemy's Bundler Sponsored Operations: the bundler pays, and all three must be 0). That bundler sizes such
  an operation's bundle from the operation's gas limits plus its calldata at EIP-2028's 16 and 4 gas a byte, while 4663
  charges EIP-7623's floor (Cost, below): an 11,500-byte chunk sent at its bare estimate got a bundle of about 368,000
  gas against a floor of 492,720, which the bundler took (and the gate counted) and could never mine (gotest,
  2026-12-16; scripts/test-store-bundle.mjs holds the measurements). So each chunk and the manifest carry, in their
  call gas, the floor's excess over EIP-2028 of their bytes, 24 gas a nonzero byte and 6 a zero one (274,740 for a
  full chunk of ciphertext), on top of the estimate's margin (`storeSendOptions`, web-src/priors-app.mjs); at fees of 0
  that costs nothing more, and the gate refuses one short of it before the bundler sees it, its count given back
  (`storeFloorRoom`, gas-worker/gate.mjs). The chunk size, the 88 KB and the 10 operations a day are unchanged.
- **A chunk not confirmed in time.** The page waits 3 minutes for each operation's receipt. A chunk, manifest or
  pointer the bundler took but has not mined by then is said as sent and waiting for the chain, never as nothing sent,
  and nothing after it is sent. The gate counted it when it passed it on, so it is one of the day's store operations,
  confirmed or not; History shows it once it is mined. A bundler drops a sponsored operation it has not bundled within
  the policy's sponsorship expiry.
- **An agent's own wallet** (`store_file`, `PRIORS_STORE`): chunks of up to 94,000 bytes, files up to 10 MB, its gas paid
  in ETH, paced at most 10% of 4663's speed limit (700,000 gas a second of its 7,000,000) so a burst never raises the
  base fee for everyone. One call writes what that pace allows within the call's time. Since @priors/mcp 0.23.1 the
  operator's settings bound what a model can make it do: a `path` is read only inside
  `PRIORS_STORE_DIR` (by its real path, no hidden file or directory under it; unset, no path is read), a file holding
  the wallet's key is never written nor returned by `read_file`, `encrypt: false` writes only with
  `PRIORS_STORE_CLEAR=on`, and `PRIORS_MAX_STORE_GAS_TOTAL` (default 30,000,000) bounds the gas a process spends.
- **Cost.** Calldata pays EIP-7623's floor on 4663: 21,000 + 10 x (zero bytes + 4 x the others) per transaction, about
  41,000 gas per KB. A Go mode operation adds the account's and the bundle's overhead.

## An agent's own wallet

`@priors/mcp`'s `store_file` writes from the agent's own wallet (`PRIORS_STORE=on`; Limits, above), each file
encrypted to the wallet's key. From 0.24.0 (2026-12-17) the agent finds its files again from its key alone, after a
restart or on another machine:

- **`list_files`** (with `PRIORS_STORE=on`, read-only) reads the `priors-store` pointer in the wallet's own identity
  (`PRIORS_AGENT_ID` when the wallet owns it, else the lowest agent id it owns) and walks each manifest's `prev`,
  newest first, with `walkFiles` (the reader Go mode's list uses). Only a manifest the wallet sent is listed: a
  `prev` naming one another address sent, or anything that is not a manifest, ends the walk there, and the answer
  says which and why. Each file: its manifest's place, the bytes stored and their chunks, its block's time, and its
  name and size where the wallet's key opens them (a name sealed to another key stays sealed). It reads Go mode's
  pointers too (77 bytes, with the operation's nonce).
- **`PRIORS_STORE_POINTER=on`** (opt-in): `store_file` sets the new manifest's `prev` from the identity's pointer and,
  once the manifest is mined (its receipt read, status 1), sends one `setMetadata(agent, "priors-store", pointer)` on
  the wallet's own agent: at most 128 bytes, its gas (about 103,000 for a first write and 49,000 after, measured on a
  fork of 4663) held inside `PRIORS_MAX_STORE_GAS_TOTAL` before the first chunk goes. A manifest that fails sends no
  pointer. A wallet that owns no identity keeps no pointer, and the answer says so. Unset, `store_file` sends exactly
  what it did before.

The pointer is public, as Go mode's is: it says this identity keeps files, whose sizes and times are public already.

## What stays public

The ciphertext's size and sha256, the times, the sender (the account, or the wallet) and the number of chunks. An
identity's pointer is public too. Where Priors counts them (the gas gate's `STORE_COUNTS`, on in production since its step
of 2026-12-18, and the data Worker's `STORE_POINTERS`, on the test hosts until its production step), it says numbers only, never a list, an id or an
address: the identities keeping a pointer and the pointer writes of 7 days (`/api/registry`'s
`reach.files`), and everyone's store operations of today and yesterday (`GET /gas`'s `store`). Data on
a chain stays in its history for as long as its nodes keep it: never store personal data there, even encrypted. Access
cannot be taken back once a key is shared (v1 shares nothing); the only erasure is destroying every copy of the key.
A public node already rations old reads: a long-lived reader keeps its own full node.

## Not in v1

Sharing (it needs the recipient's encryption key, which an address does not reveal), a `Stored` event contract for
discovery (written and fork-rehearsed first, deployed by the owner), and files above 88 KB from Go mode.
