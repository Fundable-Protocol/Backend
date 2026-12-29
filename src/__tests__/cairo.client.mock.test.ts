import './helpers/testEnv';
import test from "node:test"
import assert from "node:assert/strict"

import {
  createCairoCampaignClient,
  createCampaignChainClient,
} from "../services/cairo/campaignFactory.client"

test("createCairoCampaignClient returns mock client when CAIRO_MOCK=true", async () => {
  const prev = process.env.CAIRO_MOCK
  process.env.CAIRO_MOCK = "true"

  try {
    const client = createCairoCampaignClient()
    await client.assertContractAccessible("0x1")
    const result = await client.createCampaign({
      campaignRef: "ABCDE",
      targetAmount: "1",
      donationToken: "0x1",
    })
    assert.ok(result.transactionHash.startsWith("0xmock_"))
    assert.equal(result.campaignId, "mock_ABCDE")
  } finally {
    if (prev === undefined) delete process.env.CAIRO_MOCK
    else process.env.CAIRO_MOCK = prev
  }
})

test("CHAIN_BACKEND=mock selects the mock client without changing Cairo legacy mode", async () => {
  const previousBackend = process.env.CHAIN_BACKEND
  const previousCairoMock = process.env.CAIRO_MOCK
  process.env.CHAIN_BACKEND = "mock"
  process.env.CAIRO_MOCK = "false"

  try {
    const result = await createCampaignChainClient().createCampaign({
      campaignRef: "ABCDE",
      targetAmount: "1",
      donationToken: "0x1",
    })
    assert.equal(result.campaignId, "mock_ABCDE")
  } finally {
    if (previousBackend === undefined) delete process.env.CHAIN_BACKEND
    else process.env.CHAIN_BACKEND = previousBackend
    if (previousCairoMock === undefined) delete process.env.CAIRO_MOCK
    else process.env.CAIRO_MOCK = previousCairoMock
  }
})

test("CHAIN_BACKEND=starknet takes precedence over CAIRO_MOCK", () => {
  const previousBackend = process.env.CHAIN_BACKEND
  const previousCairoMock = process.env.CAIRO_MOCK
  process.env.CHAIN_BACKEND = "starknet"
  process.env.CAIRO_MOCK = "true"

  try {
    assert.throws(
      () => createCampaignChainClient(),
      { message: "Missing required env var: CAIRO_RPC_URL" },
    )
  } finally {
    if (previousBackend === undefined) delete process.env.CHAIN_BACKEND
    else process.env.CHAIN_BACKEND = previousBackend
    if (previousCairoMock === undefined) delete process.env.CAIRO_MOCK
    else process.env.CAIRO_MOCK = previousCairoMock
  }
})

