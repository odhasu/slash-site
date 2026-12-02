// Network of the live pool, written by scripts/go-live.mjs. A config set before this file (tests) wins.
globalThis.HYDE_CONFIG ??= {
  "chainId": 99901,
  "rpc": "https://rpc.elysium.kinetiq.xyz",
  "readRpc": "https://rpc.montramarkets.xyz",
  "pool": "0x99a6126bce505e545aa8739e5fb3657e07ea1089",
  "buy": "0x02666ccd0bea0456a4962761620c6cb92ff703c8",
  "curves": {
    "0x31023a9a3e5711122670e5ee49353a5ccc8e75f4": "0x426eba31e8c929ae5f3151753796c56cd96ee85b",
    "0x7d1904bfb2472a0ef97d886139a4236060e064ab": "0xe23e9f76a2819bdf9a5add778424f38bcb4a4d54",
    "0x51d9243d87ad13d7eca55ab57357b2b5fc8241f2": "0x284b251c1e19ed6062da8bb7860d6e8c31f116aa",
    "0xfee823be55ee12b8c3a76aff0bd69470afaf2348": "0x46dbb5a0db050a16a64a52625825d452f65b0955",
    "0x84941cb4495ff9c79af81ebcd46124809e65f7ec": "0x1fa7122bac6bc629e51d203765a3032499e075ee"
  },
  "startBlock": 13289510,
  "indexer": "/api/indexer",
  "relayer": "/api/relayer",
  "wasm": "/app/circuits/transaction2.wasm",
  "zkey": "/app/circuits/transaction2.zkey",
  "tokens": [
    {
      "symbol": "HYPE",
      "name": "Hyperliquid",
      "address": "0x0000000000000000000000000000000000000000",
      "decimals": 18,
      "dp": 3,
      "sizes": [
        1,
        10,
        100,
        1000
      ]
    },
    {
      "symbol": "USDC",
      "name": "USD Coin",
      "address": "0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65",
      "decimals": 6,
      "dp": 2,
      "sizes": [
        10,
        100,
        1000,
        10000
      ]
    }
  ],
  "locker": "0x39E49764f22bc76e7b690538e78F607251a95fe0",
  "locks": "0x4c43659E10276e7b0B68df3D389071165E3C5Ea7"
};
