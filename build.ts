import fs from "fs/promises";
import { Logger } from "@rabbit-company/logger";

await fs.rm("./module", { recursive: true, force: true });
await fs.rm("./dist", { recursive: true, force: true });

const logger = new Logger();

logger.info("Start bulding module...");
let moduleBuild = await Bun.build({
	entrypoints: ["./src/index.ts"],
	outdir: "./module",
	target: "browser",
	format: "esm",
	naming: "rate-limiter.[ext]",
	dts: true,
});

if (moduleBuild.success) {
	await fs.cp("./module/rate-limiter.js", "./examples/website/rate-limiter.js");
	logger.info("Bulding module complete");
} else {
	logger.error("Bulding module failed");
}
