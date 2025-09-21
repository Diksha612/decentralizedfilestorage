// server.js
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const { ethers } = require("ethers");

const PORT = process.env.PORT || 4000;
const DATA_FILE = path.join(__dirname, "data.json");

const app = express();
app.use(cors());
app.use(express.json({ limit: "10mb" }));

// Ensure data file exists
if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, JSON.stringify({ records: [] }, null, 2), "utf8");
}

function readData() {
  return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
}

function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2), "utf8");
}

/**
 * Expected message format from frontend:
 *   Store CID:${cid}|timestamp:${timestamp}
 * Example:
 *   "Store CID:QmFoo...|timestamp:1690000000000"
 *
 * The backend will:
 *  - recover the address from signature,
 *  - compare with the provided address,
 *  - store { address, cid, timestamp, signature, storedAt }
 */

// POST /api/store
app.post("/api/store", async (req, res) => {
  try {
    const { address, cid, signature, timestamp } = req.body || {};

    if (!address || !cid || !signature || !timestamp) {
      return res.status(400).send("Missing address, cid, signature or timestamp");
    }

    // Recreate message exactly as frontend signs it
    const message = `Store CID:${cid}|timestamp:${timestamp}`;

    // Recover signer address
    let recovered;
    try {
      recovered = ethers.verifyMessage(message, signature);
    } catch (e) {
      return res.status(400).send("Invalid signature format");
    }

    if (recovered.toLowerCase() !== address.toLowerCase()) {
      return res.status(400).send("Signature does not match address");
    }

    // Persist record
    const data = readData();
    data.records.push({
      address: address.toLowerCase(),
      cid,
      timestamp: String(timestamp),
      signature,
      storedAt: Date.now(),
    });
    writeData(data);

    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("POST /api/store error:", err);
    return res.status(500).send("Server error");
  }
});

// GET /api/files/:address
app.get("/api/files/:address", (req, res) => {
  try {
    const addr = (req.params.address || "").toLowerCase();
    if (!addr || !addr.startsWith("0x")) {
      return res.status(400).send("Invalid address");
    }
    const data = readData();
    const items = data.records
      .filter((r) => r.address === addr)
      .map((r) => ({
        cid: r.cid,
        timestamp: r.timestamp,
        storedAt: r.storedAt,
      }));
    return res.json({ items });
  } catch (err) {
    console.error("GET /api/files/:address error:", err);
    return res.status(500).send("Server error");
  }
});

// optional: list all records (admin/debug)
app.get("/api/files", (req, res) => {
  try {
    const data = readData();
    return res.json({ items: data.records });
  } catch (err) {
    console.error("GET /api/files error:", err);
    return res.status(500).send("Server error");
  }
});

app.listen(PORT, () => {
  console.log(`Backend running — http://localhost:${PORT}`);
});
