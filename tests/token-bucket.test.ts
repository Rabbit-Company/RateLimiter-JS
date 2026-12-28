import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { RateLimiter, Algorithm } from "../src/index";

describe("Token Bucket Algorithm", () => {
	let limiter: RateLimiter;

	beforeEach(() => {
		limiter = new RateLimiter({
			algorithm: Algorithm.TOKEN_BUCKET,
			max: 5,
			refillRate: 1,
			refillInterval: 500,
		});
	});

	afterEach(() => {
		limiter.clear();
	});

	describe("basic functionality", () => {
		test("should start with full bucket", () => {
			const result = limiter.check("/api", "user1");
			expect(result).toMatchObject({
				limited: false,
				remaining: 4,
				limit: 5,
			});
		});

		test("should consume tokens on each request", () => {
			for (let i = 0; i < 5; i++) {
				const result = limiter.check("/api", "user1");
				expect(result.remaining).toBe(4 - i);
				expect(result.limited).toBe(false);
			}

			// Sixth request should be limited
			const result = limiter.check("/api", "user1");
			expect(result.limited).toBe(true);
			expect(result.remaining).toBe(0);
		});

		test("should count all requests including when empty", () => {
			// Use all tokens
			for (let i = 0; i < 5; i++) {
				limiter.check("/api", "user1");
			}

			// Next requests are blocked but counted
			for (let i = 6; i <= 8; i++) {
				const result = limiter.check("/api", "user1");
				expect(result).toMatchObject({
					limited: true,
					current: i,
					remaining: 0,
				});
			}
		});
	});

	describe("token refill", () => {
		test("should refill tokens after interval", () => {
			// Exhaust all tokens
			for (let i = 0; i < 5; i++) {
				limiter.check("/api", "user1");
			}

			// Verify limited
			expect(limiter.check("/api", "user1").limited).toBe(true);

			// Wait for one refill interval (500ms + buffer)
			Bun.sleepSync(550);

			// Should have 1 token available
			const result = limiter.check("/api", "user1");
			expect(result.limited).toBe(false);
			expect(result.remaining).toBe(0); // Used the refilled token
		});

		test("should refill multiple tokens over time", () => {
			// Exhaust all tokens
			for (let i = 0; i < 5; i++) {
				limiter.check("/api", "user1");
			}

			// Wait for 3 refill intervals
			Bun.sleepSync(1550);

			// Should have 3 tokens available
			const result = limiter.check("/api", "user1");
			expect(result.limited).toBe(false);
			expect(result.remaining).toBe(2); // 3 refilled - 1 used = 2
		});

		test("should not exceed max capacity when refilling", () => {
			// Use 2 tokens
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			// Wait for many refill intervals
			Bun.sleepSync(3000);

			// Should be capped at max (5)
			const result = limiter.check("/api", "user1");
			expect(result.remaining).toBe(4); // max(5) - 1 used = 4
		});
	});

	describe("reset time calculation", () => {
		test("should return reset time close to now when bucket is nearly full", () => {
			const now = Date.now();
			const result = limiter.check("/api", "user1");

			// When bucket has tokens remaining, reset should be approximately now + refillInterval
			// But if bucket is nearly full (4 out of 5), reset can be close to now
			expect(result.reset).toBeGreaterThanOrEqual(now);
			expect(result.reset).toBeLessThanOrEqual(now + 600); // Should be within refillInterval + buffer
		});

		test("should return reset time equal to next refill interval when tokens consumed", () => {
			const limiter = new RateLimiter({
				algorithm: Algorithm.TOKEN_BUCKET,
				max: 2,
				refillRate: 1,
				refillInterval: 1000,
			});

			// Consume one token
			limiter.check("/api", "user1");

			const now = Date.now();
			const result = limiter.check("/api", "user1");

			// Reset should be approximately now + refillInterval (1000ms)
			expect(result.reset).toBeGreaterThanOrEqual(now);
			expect(result.reset).toBeLessThanOrEqual(now + 1100);
		});

		test("should have reset time indicating next token availability when limited", () => {
			const limiter = new RateLimiter({
				algorithm: Algorithm.TOKEN_BUCKET,
				max: 2,
				refillRate: 1,
				refillInterval: 1000,
			});

			// Exhaust tokens
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const now = Date.now();
			const result = limiter.check("/api", "user1");

			expect(result.limited).toBe(true);
			// Reset should indicate when next token is available (~1 second from now)
			expect(result.reset).toBeGreaterThanOrEqual(now);
			expect(result.reset).toBeLessThanOrEqual(now + 1100);
		});

		test("should not return reset time far in the future", () => {
			const limiter = new RateLimiter({
				algorithm: Algorithm.TOKEN_BUCKET,
				max: 500,
				refillRate: 100,
				refillInterval: 1000,
			});

			const now = Date.now();
			const result = limiter.check("/api", "user1");

			// Reset should never be more than one refill interval in the future
			// This was the bug: reset was being calculated as time to refill entire bucket
			expect(result.reset).toBeLessThanOrEqual(now + 1100);

			// Specifically, it should NOT be years in the future
			const oneYearFromNow = now + 365 * 24 * 60 * 60 * 1000;
			expect(result.reset).toBeLessThan(oneYearFromNow);
		});

		test("time until reset should decrease as refill approaches", () => {
			const limiter = new RateLimiter({
				algorithm: Algorithm.TOKEN_BUCKET,
				max: 2,
				refillRate: 1,
				refillInterval: 1000,
			});

			// Exhaust tokens
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const now1 = Date.now();
			const result1 = limiter.get("/api", "user1");
			const timeUntilReset1 = result1.reset - now1;

			// Wait 500ms
			Bun.sleepSync(500);

			const now2 = Date.now();
			const result2 = limiter.get("/api", "user1");
			const timeUntilReset2 = result2.reset - now2;

			// Time until reset should be less (we're closer to the next refill)
			expect(timeUntilReset2).toBeLessThan(timeUntilReset1);
			// Should be approximately 500ms less
			expect(timeUntilReset1 - timeUntilReset2).toBeGreaterThan(400);
			expect(timeUntilReset1 - timeUntilReset2).toBeLessThan(600);
		});
	});

	describe("get method (check without consuming)", () => {
		test("should return current state without consuming tokens", () => {
			limiter.check("/api", "user1"); // Consume 1 token

			const status1 = limiter.get("/api", "user1");
			const status2 = limiter.get("/api", "user1");

			// Both calls should return the same remaining count
			expect(status1.remaining).toBe(4);
			expect(status2.remaining).toBe(4);
		});

		test("should reflect token refills in get", () => {
			// Exhaust tokens
			for (let i = 0; i < 5; i++) {
				limiter.check("/api", "user1");
			}

			expect(limiter.get("/api", "user1").remaining).toBe(0);

			// Wait for refill
			Bun.sleepSync(550);

			// get should show refilled tokens without consuming
			expect(limiter.get("/api", "user1").remaining).toBe(1);
			expect(limiter.get("/api", "user1").remaining).toBe(1); // Still 1
		});

		test("should calculate correct reset time in get method", () => {
			const limiter = new RateLimiter({
				algorithm: Algorithm.TOKEN_BUCKET,
				max: 2,
				refillRate: 1,
				refillInterval: 1000,
			});

			// Consume tokens
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const now = Date.now();
			const status = limiter.get("/api", "user1");

			// Reset should be within next refill interval
			expect(status.reset).toBeGreaterThanOrEqual(now);
			expect(status.reset).toBeLessThanOrEqual(now + 1100);
		});
	});

	describe("isolation", () => {
		test("should isolate buckets by endpoint", () => {
			limiter.check("/api/one", "user1");
			limiter.check("/api/one", "user1");

			const result1 = limiter.check("/api/one", "user1");
			const result2 = limiter.check("/api/two", "user1");

			expect(result1.remaining).toBe(2);
			expect(result2.remaining).toBe(4); // Fresh bucket
		});

		test("should isolate buckets by identifier", () => {
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const result1 = limiter.check("/api", "user1");
			const result2 = limiter.check("/api", "user2");

			expect(result1.remaining).toBe(2);
			expect(result2.remaining).toBe(4); // Fresh bucket
		});
	});

	describe("cleanup", () => {
		test("should not refill a bucket before its tokens are back", async () => {
			const limiter = new RateLimiter({ algorithm: Algorithm.TOKEN_BUCKET, max: 20, refillRate: 1, refillInterval: 100, cleanupInterval: 50 });
			for (let i = 0; i < 30; i++) limiter.check("/api", "user1");

			await new Promise((resolve) => setTimeout(resolve, 350));

			let allowed = 0;
			for (let i = 0; i < 30; i++) if (!limiter.check("/api", "user1").limited) allowed++;
			expect(allowed).toBeGreaterThanOrEqual(3);
			expect(allowed).toBeLessThan(10);
			limiter.clear();
		});

		test("should remove buckets that are full again", async () => {
			const limiter = new RateLimiter({ algorithm: Algorithm.TOKEN_BUCKET, max: 4, refillRate: 2, refillInterval: 50, cleanupInterval: 25 });
			for (let i = 0; i < 10; i++) limiter.check("/api", "user1");
			expect(limiter.getSize()).toBe(1);

			await new Promise((resolve) => setTimeout(resolve, 250));
			expect(limiter.getSize()).toBe(0);
			limiter.clear();
		});
	});
});
