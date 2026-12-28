import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { RateLimiter, Algorithm } from "../src/index";

describe("Sliding Window Algorithm", () => {
	let limiter: RateLimiter;

	beforeEach(() => {
		limiter = new RateLimiter({
			algorithm: Algorithm.SLIDING_WINDOW,
			window: 1000,
			max: 5,
			precision: 100,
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

		test("should accurately count requests within precision windows", () => {
			const result1 = limiter.check("/api", "user1");
			expect(result1).toMatchObject({
				limited: false,
				current: 1,
				remaining: 4,
			});

			const result2 = limiter.check("/api", "user1");
			expect(result2).toMatchObject({
				limited: false,
				current: 2,
				remaining: 3,
			});
		});
	});

	describe("sliding behavior", () => {
		test("should expire old requests as window slides", () => {
			// Make 2 requests
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			// Wait for window to slide past these requests
			Bun.sleepSync(1100);

			// Old requests should be expired, new ones allowed
			const result = limiter.check("/api", "user1");
			expect(result).toMatchObject({
				limited: false,
				current: 1,
				remaining: 4,
			});
		});

		test("should maintain count for requests within window", () => {
			limiter.check("/api", "user1");

			// Wait 600ms (within 1000ms window)
			Bun.sleepSync(600);

			// First request should still count
			const result = limiter.check("/api", "user1");
			expect(result.current).toBe(2);
		});

		test("should partially expire requests as window slides", () => {
			// Make 3 requests at time 0
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			// Wait 600ms
			Bun.sleepSync(600);

			// Make 2 more requests
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			// Total should be 5 (all within 1000ms window)
			expect(limiter.get("/api", "user1").current).toBe(5);

			// Wait another 500ms (1100ms total from first requests)
			Bun.sleepSync(500);

			// First 3 requests should have expired, leaving 2
			const result = limiter.get("/api", "user1");
			expect(result.current).toBe(2);
			expect(result.remaining).toBe(3);
		});
	});

	describe("precision buckets", () => {
		test("should group requests into precision buckets", () => {
			// Make requests within same 100ms bucket
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const entry = limiter.getEntry("/api", "user1");
			expect(entry?.buckets?.size).toBe(1);
		});

		test("should create new buckets for different time slots", async () => {
			limiter.check("/api", "user1");

			// Wait for next precision bucket
			await Bun.sleep(150);

			limiter.check("/api", "user1");

			const entry = limiter.getEntry("/api", "user1");
			expect(entry?.buckets?.size).toBe(2);
		});
	});

	describe("reset time calculation", () => {
		test("should set reset time based on oldest request", () => {
			const beforeCheck = Date.now();
			limiter.check("/api", "user1");

			const result = limiter.get("/api", "user1");

			// Reset should be when the oldest bucket expires (oldest + window)
			expect(result.reset).toBeGreaterThanOrEqual(beforeCheck + 900);
			expect(result.reset).toBeLessThanOrEqual(beforeCheck + 1100);
		});

		test("should update reset time as requests expire", () => {
			limiter.check("/api", "user1");

			Bun.sleepSync(300);

			limiter.check("/api", "user1");

			const result1 = limiter.get("/api", "user1");

			// Wait for first request to expire
			Bun.sleepSync(800);

			const result2 = limiter.get("/api", "user1");

			// Reset time should have advanced (now based on second request)
			expect(result2.reset).toBeGreaterThan(result1.reset);
		});
	});

	describe("rapid bursts", () => {
		test("should handle rapid bursts within precision windows", () => {
			// Make 100 requests within the same 100ms precision window
			for (let i = 0; i < 100; i++) {
				limiter.check("/api", "user1");
			}

			const result = limiter.check("/api", "user1");
			expect(result).toMatchObject({
				limited: true,
				current: 101,
				remaining: 0,
			});
		});

		test("should recover after burst window expires", () => {
			// Make burst of requests
			for (let i = 0; i < 10; i++) {
				limiter.check("/api", "user1");
			}

			// Wait for window to expire
			Bun.sleepSync(1100);

			const result = limiter.check("/api", "user1");
			expect(result).toMatchObject({
				limited: false,
				current: 1,
				remaining: 4,
			});
		});
	});

	describe("get method (check without incrementing)", () => {
		test("should return current state without incrementing", () => {
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const status1 = limiter.get("/api", "user1");
			const status2 = limiter.get("/api", "user1");

			expect(status1.current).toBe(2);
			expect(status2.current).toBe(2);
		});

		test("should return fresh state for new endpoints", () => {
			const result = limiter.get("/new", "user1");
			expect(result).toMatchObject({
				limited: false,
				current: 0,
				remaining: 5,
			});
		});

		test("should clean up expired buckets when getting status", () => {
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			// Wait for window to expire
			Bun.sleepSync(1100);

			const result = limiter.get("/api", "user1");
			expect(result).toMatchObject({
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
			expect(result2.current).toBe(1);
		});

		test("should isolate counts by identifier", () => {
			limiter.check("/api", "user1");
			limiter.check("/api", "user1");

			const result1 = limiter.check("/api", "user1");
			const result2 = limiter.check("/api", "user2");

			expect(result1.current).toBe(3);
			expect(result2.current).toBe(1);
		});
	});

	describe("cleanup", () => {
		test("should keep requests that are still inside the window", async () => {
			const limiter = new RateLimiter({ algorithm: Algorithm.SLIDING_WINDOW, max: 5, window: 600, precision: 20, cleanupInterval: 50 });
			limiter.check("/api", "user1");
			await new Promise((resolve) => setTimeout(resolve, 400));
			for (let i = 0; i < 5; i++) limiter.check("/api", "user1");

			// The first request has left the window, the five newer ones have not
			await new Promise((resolve) => setTimeout(resolve, 350));
			expect(limiter.check("/api", "user1").limited).toBe(true);
			limiter.clear();
		});

		test("should remove entries when every request has left the window", async () => {
			const limiter = new RateLimiter({ algorithm: Algorithm.SLIDING_WINDOW, max: 5, window: 100, precision: 10, cleanupInterval: 25 });
			limiter.check("/api", "user1");
			expect(limiter.getSize()).toBe(1);

			await new Promise((resolve) => setTimeout(resolve, 250));
			expect(limiter.getSize()).toBe(0);
			limiter.clear();
		});
	});
});
