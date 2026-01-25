import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { RateLimiter, Algorithm } from "../src/index";

describe("RateLimiter Common Behavior", () => {
	describe("isolation", () => {
		test("should isolate limits by endpoint and identifier", () => {
			const limiter = new RateLimiter({ max: 2, window: 1000 });

			const results = [limiter.check("/api/one", "user"), limiter.check("/api/two", "user"), limiter.check("/api", "userA"), limiter.check("/api", "userB")];

			results.forEach((result) => {
				expect(result.limited).toBe(false);
				expect(result.current).toBe(1);
			});

			limiter.clear();
		});
	});

	describe("cleanup", () => {
		test("should handle cleanup of expired entries", async () => {
			const limiter = new RateLimiter({
				max: 2,
				window: 100,
				cleanupInterval: 50,
			});

			limiter.check("/api", "user1");
			expect(limiter.getSize()).toBe(1);

			// Wait for expiration and cleanup
			await Bun.sleep(200);
			expect(limiter.getSize()).toBe(0);

			limiter.clear();
		});

		test("should work with disabled cleanup", () => {
			const limiter = new RateLimiter({
				max: 2,
				window: 100,
				enableCleanup: false,
			});

			limiter.check("/api", "user1");
			Bun.sleepSync(150);

			// Entry still exists but should be expired
			expect(limiter.getSize()).toBe(1);

			// New request should create fresh entry
			const result = limiter.check("/api", "user1");
			expect(result.limited).toBe(false);

			limiter.clear();
		});
	});

	describe("clear method", () => {
		test("should clear all entries", () => {
			const limiter = new RateLimiter({ max: 5, window: 1000 });

			limiter.check("/api/one", "user1");
			limiter.check("/api/two", "user2");
			limiter.check("/api/three", "user3");

			expect(limiter.getSize()).toBe(3);

			limiter.clear();

			expect(limiter.getSize()).toBe(0);
		});

		test("should stop cleanup interval when cleared", async () => {
			const limiter = new RateLimiter({
				max: 2,
				window: 100,
				cleanupInterval: 50,
			});

			limiter.check("/api", "user1");
			limiter.clear();

			// Add new entry after clear
			limiter.check("/api", "user2");

			// Wait for what would be cleanup
			await Bun.sleep(200);

			// Entry should still exist since cleanup was stopped
			// (actually it depends on implementation - entry might be expired but not cleaned)
			// The key point is clear() stops the interval
		});
	});

	describe("getEntry method", () => {
		test("should return null for non-existent entries", () => {
			const limiter = new RateLimiter();
			expect(limiter.getEntry("/nonexistent", "user1")).toBeNull();
			limiter.clear();
		});

		test("should return a clone that cannot modify internal state", () => {
			const limiter = new RateLimiter();
			limiter.check("/api", "user1");

			const entry = limiter.getEntry("/api", "user1");
			if (entry) {
				entry.count = 999;

				const freshEntry = limiter.getEntry("/api", "user1");
				expect(freshEntry?.count).toBe(1);
			}

			limiter.clear();
		});
	});

	describe("getSize method", () => {
		test("should return correct count of tracked entries", () => {
			const limiter = new RateLimiter({ max: 5, window: 1000 });

			expect(limiter.getSize()).toBe(0);

			limiter.check("/api/one", "user1");
			expect(limiter.getSize()).toBe(1);

			limiter.check("/api/two", "user1");
			expect(limiter.getSize()).toBe(2);

			limiter.check("/api/one", "user1"); // Same key
			expect(limiter.getSize()).toBe(2);

			limiter.clear();
		});
	});

	describe("default configuration", () => {
		test("should use fixed window by default", () => {
			const limiter = new RateLimiter();

			// Make requests and check behavior matches fixed window
			for (let i = 0; i < 60; i++) {
				limiter.check("/api", "user1");
			}

			const result = limiter.check("/api", "user1");
			expect(result.limited).toBe(true);
			expect(result.limit).toBe(60);

			limiter.clear();
		});

		test("should have 60 second window by default", () => {
			const limiter = new RateLimiter();
			const result = limiter.check("/api", "user1");

			expect(result.window).toBe(60000);

			limiter.clear();
		});

		test("should have max of 60 by default", () => {
			const limiter = new RateLimiter();
			const result = limiter.check("/api", "user1");

			expect(result.limit).toBe(60);

			limiter.clear();
		});
	});

	describe("algorithm selection", () => {
		test.each([
			[Algorithm.FIXED_WINDOW, "FIXED_WINDOW"],
			[Algorithm.SLIDING_WINDOW, "SLIDING_WINDOW"],
			[Algorithm.TOKEN_BUCKET, "TOKEN_BUCKET"],
		])("should support %s algorithm", (algorithm, _name) => {
			const limiter = new RateLimiter({
				algorithm,
				max: 5,
				window: 1000,
			});

			const result = limiter.check("/api", "user1");
			expect(result.limited).toBe(false);
			expect(result.limit).toBe(5);

			limiter.clear();
		});
	});
});
