import test from "node:test"
import assert from "node:assert/strict"
import type { Response } from "express"

import {
  capitalizeString,
  handleResponse,
  isValidBase64String,
  isValidPlatformId,
  isValidUserId,
} from "../utils/helper"

const mockResponse = () => {
  const captured: { status?: number; body?: unknown } = {}
  const res = {
    status(code: number) {
      captured.status = code
      return this
    },
    json(body: unknown) {
      captured.body = body
      return this
    },
  }
  return { res: res as unknown as Response, captured }
}

test("handleResponse maps string payloads to message with success flag", () => {
  const { res, captured } = mockResponse()
  handleResponse(res, "created", 201)
  assert.equal(captured.status, 201)
  assert.deepEqual(captured.body, { success: true, message: "created" })
})

test("handleResponse defaults to 200 and spreads object payloads", () => {
  const { res, captured } = mockResponse()
  handleResponse(res, { id: 1, name: "campaign" })
  assert.equal(captured.status, 200)
  assert.deepEqual(captured.body, {
    success: true,
    message: "Ok",
    id: 1,
    name: "campaign",
  })
})

test("handleResponse marks 4xx and 5xx as unsuccessful", () => {
  for (const status of [400, 404, 500]) {
    const { res, captured } = mockResponse()
    handleResponse(res, "failed", status)
    assert.equal(captured.status, status)
    assert.deepEqual(captured.body, { success: false, message: "failed" })
  }
})

test("handleResponse keeps success true below 400 and lets payload override message", () => {
  const { res, captured } = mockResponse()
  handleResponse(res, { message: "custom", data: [] }, 302)
  assert.equal(captured.status, 302)
  assert.deepEqual(captured.body, { success: true, message: "custom", data: [] })
})

test("capitalizeString capitalizes each word boundary", () => {
  assert.equal(capitalizeString("hello world"), "Hello World")
  assert.equal(capitalizeString("already Capitalized"), "Already Capitalized")
  assert.equal(capitalizeString(""), "")
  assert.equal(capitalizeString("123abc def"), "123abc Def")
})

test("isValidPlatformId accepts system (any case) and UUIDs only", () => {
  assert.equal(isValidPlatformId("system"), true)
  assert.equal(isValidPlatformId("SYSTEM"), true)
  assert.equal(isValidPlatformId("System"), true)
  assert.equal(
    isValidPlatformId("550e8400-e29b-41d4-a716-446655440000"),
    true
  )
  assert.equal(isValidPlatformId("01ARZ3NDEKTSV4RRFFQ69G5FAV"), false)
  assert.equal(isValidPlatformId("abc123"), false)
  assert.equal(isValidPlatformId(""), false)
})

test("isValidUserId accepts UUID, ULID, and alphanumeric custom IDs", () => {
  assert.equal(isValidUserId("550e8400-e29b-41d4-a716-446655440000"), true)
  assert.equal(isValidUserId("01ARZ3NDEKTSV4RRFFQ69G5FAV"), true)
  assert.equal(isValidUserId("abc123XYZ"), true)
  assert.equal(isValidUserId("a"), true)
})

test("isValidUserId rejects empty, spaced, and punctuated IDs", () => {
  assert.equal(isValidUserId(""), false)
  assert.equal(isValidUserId("abc def"), false)
  assert.equal(isValidUserId("abc-def"), false)
  assert.equal(isValidUserId("abc_def"), false)
  assert.equal(isValidUserId("user@example.com"), false)
})

test("isValidBase64String accepts padded and unpadded quartets", () => {
  assert.equal(isValidBase64String(""), true)
  assert.equal(isValidBase64String("TWFu"), true)
  assert.equal(isValidBase64String("TWE="), true)
  assert.equal(isValidBase64String("TQ=="), true)
  assert.equal(isValidBase64String("aGVsbG8gd29ybGQ="), true)
})

test("isValidBase64String rejects bad padding, spaces, and url-safe alphabets", () => {
  assert.equal(isValidBase64String("TQ="), false)
  assert.equal(isValidBase64String("TWF"), false)
  assert.equal(isValidBase64String("TW Fu"), false)
  assert.equal(isValidBase64String("####"), false)
  assert.equal(isValidBase64String("-_8="), false)
  assert.equal(isValidBase64String("TWFu===="), false)
})
