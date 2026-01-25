import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { RateLimiter, Algorithm } from "../src/index";

describe("Fixed Window Algorithm", () => {
	let limiter: RateLimiter;

	beforeEach(() => {
		limiter = new RateLimiter({
			algorithm: Algorithm.FIXED_WINDOW,
			window: 1000,
			max: 5,
			cleanupInterval: 100,
		});
	});

	afterEach(() => {
		limiter.clear();
	});

	describe("basic functionality", () => {
		test("should allow requests up to max limit", () => {
			for (let i = 1; i <= 5; i++) {
				const result = limiter.check("/api", "user1");
				expect(result).toMatchObject({
					limited: false,
					current: i,
					remaining: 5 - i,
					limit: 5,
					window: 1000,
				});
			}
		});

		test("should limit requests after max is exceeded", () => {
			// Use up the limit
			for (let i = 0; i < 5; i++) {
				limiter.check("/api", "user1");
			}

			// Next request should be limited
			const result = limiter.check("/api", "user1");
			expect(result).toMatchObject({
				limited: true,
				current: 6,
				remaining: 0,
			});
		});

		test("should count all requests including limited ones", () => {
			// Make 10 requests
			for (let i = 1; i <= 10; i++) {
				const result = limiter.check("/api", "user1");
				expect(result.current).toBe(i);
				expect(result.limited).toBe(i > 5);
			}
		});
	});

	describe("window reset", () => {
		test("should reset count after window expires", () => {
			// Exhaust the limit
			for (let i = 0; i < 5; i++) {
				limiter.check("/api", "user1");
			}

			// Verify limited
			expect(limiter.check("/api", "user1").limited).toBe(true);

			// Wait for window to expire
			Bun.sleepSync(1100);

			// Should allow new requests
			const result = limiter.check("/api", "user1");
			expect(result).toMatchObject({
				limited: false,
				current: 1,
				remaining: 4,
			});
		});

		test("should set correct reset time", () => {
			const now = Date.now();
			const result = limiter.check("/api", "user1");

			// Reset should be approximately now + window (1000ms)
			expect(result.reset).toBeGreaterThanOrEqual(now + 900);
			expect(result.reset).toBeLessThanOrEqual(now + 1100);
		});

		test("should maintain same reset time within window", () => {
			const result1 = limiter.check("/api", "user1");
			Bun.sleepSync(100);
			const result2 = limiter.check("/api", "user1");

			// Reset time should be the same (same window)
			expect(result1.reset).toBe(result2.reset);
		});

		test("should get new reset time after window expires", () => {
			const result1 = limiter.check("/api", "user1");

			// Wait for window to expire
			Bun.sleepSync(1100);

			const result2 = limiter.check("/api", "user1");

			// Reset time should be different (new window)
			expect(result2.reset).toBeGreaterThan(result1.reset);
		});
	});

	describe("rapid requests", () => {
		test("should handle rapid consecutive requests", () => {
			const results = [];
			for (let i = 0; i < 20; i++) {
				results.push(limiter.check("/api", "user1"));
			}

			// First 5 should pass
			for (let i = 0; i < 5; i++) {
				expect(results[i].limited).toBe(false);
			}

			// Rest should be limited
			for (let i = 5; i < 20; i++) {
				expect(results[i].limited).toBe(true);
			}
		});
	});

	describe("get method (check without incrementing)", () => {
		test("should return current state without incrementing", () => {
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const status1 = limiter.get("/api", "user1");
			const status2 = limiter.get("/api", "user1");

			expect(status1.current).toBe(2);
			expect(status2.current).toBe(2); // Same count
		});

		test("should return fresh state for new endpoints", () => {
			const result = limiter.get("/new", "user1");
			expect(result).toMatchObject({
				limited: false,
				current: 0,
				remaining: 5,
			});
		});
	});

	describe("isolation", () => {
		test("should isolate counts by endpoint", () => {
			limiter.check("/api/one", "user1");
			limiter.check("/api/one", "user1");

			const result1 = limiter.check("/api/one", "user1");
			const result2 = limiter.check("/api/two", "user1");

			expect(result1.current).toBe(3);
			expect(result2.current).toBe(1); // Fresh counter
		});

		test("should isolate counts by identifier", () => {
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const result1 = limiter.check("/api", "user1");
			const result2 = limiter.check("/api", "user2");

			expect(result1.current).toBe(3);
			expect(result2.current).toBe(1); // Fresh counter
		});
	});

	describe("cleanup", () => {
		test("should clean up expired entries", async () => {
			limiter.check("/api", "user1");
			expect(limiter.getSize()).toBe(1);

			// Wait for window expiration + cleanup interval
			await Bun.sleep(1200);

			expect(limiter.getSize()).toBe(0);
		});
	});
});
