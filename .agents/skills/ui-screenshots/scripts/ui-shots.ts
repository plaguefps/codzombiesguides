#!/usr/bin/env bun
/**
 * Capture before/after screenshots of a UI change and pair the ones that differ.
 *
 *   .agents/skills/ui-screenshots/scripts/ui-shots --base origin/master \
 *     --page /bestiary/warden --page "/main-quests/black-ops-7/kowakujo@article table" \
 *     --click "/maps/totenreich@role=button[name=/^Map Settings/]" \
 *     --hover "/bestiary/warden@article >> text=Dread Skull"
 *
 * "Before" is the base ref, built in a temporary git worktree with its own install, or the
 * server that `--base-url` names.
 * "After" is this checkout as it is on disk, uncommitted edits included.
 * Each side runs through its own copy of verify-cod-zombies, so the two dev
 * servers never share a checkout or a Vite cache.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium, errors, webkit, type Locator, type Page } from "@playwright/test"
import sharp from "sharp"

const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, "../../../..")
const verifyScript = ".agents/skills/verify-cod-zombies/scripts/codz-verify"

const VIEWPORTS = {
	desktop: { width: 1440, height: 900 },
	mobile: { width: 390, height: 844 },
} as const
const THEMES = ["light", "dark"] as const

type ViewportName = keyof typeof VIEWPORTS
type Theme = (typeof THEMES)[number]
type Side = "before" | "after" | "current"

/** A dialog, or the box that places a tooltip, card or menu beside its trigger. */
const OPEN_POPUP = ':is([role="dialog"], [data-side])[data-open]'

/** The Effect UI inspector the dev server adds. It counts messages, so no two shots of it match. */
const HIDE_DEVTOOLS = "[data-effect-ui-devtools] { display: none !important; }"

/** Shows a popup's shadow and some of the page around it, in CSS pixels. */
const HOVER_MARGIN = 24

type Shot = { name: string; path: string } & (
	| { kind: "page"; selector: string | null }
	/** Clicks the element, and captures the viewport with what that opened. */
	| { kind: "click"; selector: string }
	/** Hovers the element, and captures it together with what that opened. */
	| { kind: "hover"; selector: string }
)

type Before =
	| { kind: "ref"; ref: string }
	| { kind: "server"; url: string }
	/** `--current` captures this checkout alone. */
	| { kind: "none" }

interface Options {
	before: Before
	shots: Shot[]
	browser: "chromium" | "webkit"
	full: boolean
	pad: number
	themes: readonly Theme[]
	viewports: ViewportName[]
	out: string
}

function fail(message: string): never {
	console.error(`error=${message}`)
	process.exit(1)
}

function git(args: string[], cwd = repoRoot) {
	return execFileSync("git", args, { cwd, encoding: "utf8" }).trim()
}

function slug(text: string) {
	return text.replace(/[^a-z0-9]+/gi, "-")
}

/** A slug never holds "--", so the parts it joins can't make one shot's name read as another's. */
function parseShot(kind: Shot["kind"], value: string): Shot {
	const at = value.indexOf("@")
	const path = at === -1 ? value : value.slice(0, at)
	const selector = at === -1 ? null : value.slice(at + 1).trim() || null
	if (!path.startsWith("/")) fail(`--${kind} must start with "/": ${value}`)
	const page = slug(path.replace(/^\/+|\/+$/g, "")) || "home"
	if (kind === "page") {
		return { kind, name: selector ? `${page}--${slug(selector)}` : page, path, selector }
	}
	if (selector === null) fail(`--${kind} needs an element, as <path>@<selector>: ${value}`)
	return { kind, name: `${page}--${kind}--${slug(selector)}`, path, selector }
}

function parseBaseUrl(value: string) {
	const url = URL.canParse(value) ? new URL(value) : null
	if (url === null || !/^https?:$/.test(url.protocol) || url.href !== `${url.origin}/`) {
		fail(`--base-url is a server's address alone, such as http://127.0.0.1:3000: ${value}`)
	}
	return url.origin
}

/** A touch screen has no hover, so the narrow viewport skips it. */
function isCaptured(shot: Shot, viewport: ViewportName) {
	return shot.kind !== "hover" || viewport !== "mobile"
}

function printHelp(): never {
	console.log(
		[
			"Usage: ui-shots [options] <--page | --click | --hover>...",
			"",
			"Options:",
			"  --base <ref>                Base git ref for 'before' (default: merge-base with origin/master)",
			"  --base-url <url>            Use a running server as 'before' (skip base worktree and install)",
			"  --current                   Capture only this checkout (skip base worktree, install, and diff)",
			"  --page <path[@selector]>    Route to capture, optionally scoped to the first visible match",
			"  --click <path@selector>     Click the element, then capture the viewport with the popup it opens",
			"  --hover <path@selector>     Hover the element, then capture it with the popup (desktop only)",
			`  --pad <px>                  Padding around --page @selector and --hover captures (default: 0, at least ${HOVER_MARGIN} for --hover)`,
			"  --full                      Capture full page height instead of first viewport (--page only)",
			"  --browser <chromium|webkit> Browser to capture in (default: chromium)",
			"  --theme <light|dark>        Limit to one theme (default: both)",
			"  --viewport <desktop|mobile> Limit to one viewport (default: desktop 1440x900 + mobile 390x844)",
			"  --out <dir>                 Output directory (default: /tmp/codz-shots/<timestamp>)",
			"  -h, --help                  Show this help message",
			"",
			"--page, --click and --hover repeat. A selector is any Playwright selector: CSS,",
			"text=Dread Skull, or role=button[name=/^Map Settings/].",
		].join("\n"),
	)
	process.exit(0)
}

function parseArgs(argv: string[]): Options {
	const shots: Shot[] = []
	const befores: Before[] = []
	let browser: Options["browser"] = "chromium"
	let full = false
	let pad = 0
	let themes: Options["themes"] = THEMES
	let viewports: Options["viewports"] = ["desktop", "mobile"]
	let out: string | null = null
	for (let i = 0; i < argv.length; i++) {
		const flag = argv[i]
		if (flag === "-h" || flag === "--help") printHelp()
		const value = argv[i + 1]
		switch (flag) {
			case "--base":
				befores.push({ kind: "ref", ref: value ?? fail("--base needs a ref") })
				i++
				break
			case "--base-url":
				befores.push({
					kind: "server",
					url: parseBaseUrl(value ?? fail("--base-url needs a URL")),
				})
				i++
				break
			case "--current":
				befores.push({ kind: "none" })
				break
			case "--page":
				shots.push(parseShot("page", value ?? fail("--page needs a path")))
				i++
				break
			case "--click":
				shots.push(parseShot("click", value ?? fail("--click needs a path@selector")))
				i++
				break
			case "--hover":
				shots.push(parseShot("hover", value ?? fail("--hover needs a path@selector")))
				i++
				break
			case "--browser":
				if (value !== "chromium" && value !== "webkit") fail("--browser is chromium or webkit")
				browser = value
				i++
				break
			case "--pad": {
				const raw = value ?? fail("--pad needs a pixel count")
				if (!/^\d+$/.test(raw)) fail("--pad must be a non-negative integer")
				pad = Number.parseInt(raw, 10)
				i++
				break
			}
			case "--full":
				full = true
				break
			case "--theme":
				if (value !== "light" && value !== "dark") fail("--theme is light or dark")
				themes = [value]
				i++
				break
			case "--viewport":
				if (value !== "desktop" && value !== "mobile") fail("--viewport is desktop or mobile")
				viewports = [value]
				i++
				break
			case "--out":
				out = resolve(value ?? fail("--out needs a directory"))
				i++
				break
			default:
				fail(`Unknown argument ${flag}. See .agents/skills/ui-screenshots/SKILL.md`)
		}
	}
	if (shots.length === 0) fail("Pass at least one --page, --click or --hover")
	if (befores.length > 1) fail("Pass only one of --base, --base-url and --current")
	for (const shot of shots) {
		const twin = shots.find(other => other.name === shot.name && other.selector !== shot.selector)
		if (twin) fail(`"${shot.selector}" and "${twin.selector}" would both save as ${shot.name}`)
		if (!viewports.some(viewport => isCaptured(shot, viewport))) {
			fail(`--hover needs the desktop viewport. Use --click for what a tap opens: ${shot.path}`)
		}
	}
	return {
		before: befores[0] ?? { kind: "ref", ref: git(["merge-base", "HEAD", "origin/master"]) },
		shots,
		browser,
		full,
		pad,
		themes,
		viewports,
		out: out ?? `/tmp/codz-shots/${Date.now()}`,
	}
}

/**
 * Starts a dev server for one checkout with that checkout's own verify harness. It throws where
 * `fail` would exit without the cleanup that callers run.
 */
function launch(checkout: string, runId: string) {
	if (!existsSync(join(checkout, verifyScript))) {
		throw new Error(`${checkout} has no ${verifyScript}. Pick a base after the harness landed.`)
	}
	const verify = (command: "launch" | "doctor") =>
		execFileSync(join(checkout, verifyScript), [command], {
			cwd: checkout,
			encoding: "utf8",
			env: { ...process.env, VERIFY_RUN_ID: runId },
			stdio: ["ignore", "pipe", "inherit"],
		})
	const output = verify("launch")
	const baseUrl = /^baseUrl=(.+)$/m.exec(output)?.[1]
	if (!baseUrl) throw new Error(`Launch in ${checkout} printed no baseUrl:\n${output}`)
	// An older base's launch may answer with the address of another checkout's server.
	verify("doctor")
	return baseUrl
}

function stop(checkout: string, runId: string) {
	try {
		execFileSync(join(checkout, verifyScript), ["cleanup"], {
			cwd: checkout,
			env: { ...process.env, VERIFY_RUN_ID: runId },
			stdio: "inherit",
		})
	} catch {
		console.error(`warning=cleanup failed for ${runId}; run codz-verify cleanup in ${checkout}`)
	}
}

/**
 * Brings every time-based animation and transition to rest: finite ones jump to their end and
 * endless ones hold their first frame. Playwright's `animations: "disabled"` would also jump
 * scroll-driven ones, such as `scroll-fade-x`, to their end and hide the fade they draw.
 * Settling can start new motion, such as an image fading in once it loads, so it repeats
 * until a pass finds nothing left to settle.
 */
async function settleAnimations(page: Page) {
	for (let pass = 0; pass < 5; pass++) {
		const settled = await page.evaluate(async () => {
			let count = 0
			for (const animation of document.getAnimations()) {
				const { playState, playbackRate, timeline, effect } = animation
				if (!(timeline instanceof DocumentTimeline) || playbackRate === 0) continue
				if (playState !== "running") continue
				if (effect?.getComputedTiming().endTime === Infinity) {
					animation.pause()
					animation.currentTime = 0
				} else {
					animation.finish()
				}
				count++
			}
			await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
			return count
		})
		if (settled === 0) return
	}
}

/** Gives up with a warning, as a shot of a page that never got ready still shows what is wrong. */
async function waitUntil(page: Page, what: string, condition: () => boolean) {
	try {
		await page.waitForFunction(condition, null, { timeout: 60_000 })
	} catch (error) {
		if (!(error instanceof errors.TimeoutError)) throw error
		console.log(`warning=${what} on ${page.url()}`)
	}
}

async function openPage(page: Page, url: string) {
	// A dev page takes about 2,600 requests, and one Vite server answers every context at once.
	await page.goto(url, { waitUntil: "load", timeout: 300_000 })
	await page.waitForLoadState("networkidle", { timeout: 15_000 }).catch(() => undefined)
	await page.addStyleTag({ content: HIDE_DEVTOOLS })
	// Only a page the server drew holds `#state`. It takes no presses until its code has run.
	await waitUntil(
		page,
		"never hydrated",
		() =>
			document.querySelector("script#state") === null ||
			performance.getEntriesByName("hydrated").length > 0,
	)
	// The server fits the map with a CSS expression. The map writes a number once it has measured
	// the screen, and only then draws its markers.
	await waitUntil(page, "map never measured the screen", () => {
		const map = document.querySelector<HTMLElement>('[data-slot="map-viewport"]')
		return map === null || Number(map.style.getPropertyValue("--map-scale")) > 0
	})
}

/**
 * Now and then Chromium draws a map's tiles softer on their first load and keeps that drawing.
 * Hiding the picture for a frame has it drawn again, the same way every time.
 */
async function redrawMap(page: Page) {
	await page.evaluate(async () => {
		const picture = document.querySelector<HTMLElement>('[data-slot="map-stage"]')
		if (picture === null) return
		const nextFrame = () =>
			new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
		picture.style.display = "none"
		await nextFrame()
		picture.style.display = ""
		await nextFrame()
	})
}

/** Waits for the images on screen, map tiles and marker icons included, then for all motion to end. */
async function settle(page: Page) {
	await waitUntil(page, "images still loading", () =>
		[...document.images].every(image => {
			const { top, right, bottom, left } = image.getBoundingClientRect()
			const isOnScreen = bottom > 0 && right > 0 && top < innerHeight && left < innerWidth
			return image.complete || !isOnScreen || !image.checkVisibility()
		}),
	)
	await redrawMap(page)
	await settleAnimations(page)
}

/** The popup that a click or a hover on the element opens, or null when none does. */
async function openPopup(page: Page, element: Locator, kind: "click" | "hover") {
	const popup = page.locator(OPEN_POPUP).filter({ visible: true }).first()
	try {
		await element[kind]()
		await popup.waitFor({ timeout: 5_000 })
		return popup
	} catch (error) {
		if (error instanceof errors.TimeoutError) return null
		throw error
	}
}

/** Captures the part of the viewport that holds every element, with a margin. */
async function captureAround(page: Page, elements: Locator[], margin: number, file: string) {
	const boxes = (await Promise.all(elements.map(element => element.boundingBox()))).filter(
		box => box !== null,
	)
	const viewport = page.viewportSize()
	if (boxes.length < elements.length || viewport === null) return false
	const x = Math.max(0, Math.floor(Math.min(...boxes.map(box => box.x)) - margin))
	const y = Math.max(0, Math.floor(Math.min(...boxes.map(box => box.y)) - margin))
	const right = Math.min(
		viewport.width,
		Math.ceil(Math.max(...boxes.map(box => box.x + box.width)) + margin),
	)
	const bottom = Math.min(
		viewport.height,
		Math.ceil(Math.max(...boxes.map(box => box.y + box.height)) + margin),
	)
	await page.screenshot({
		path: file,
		clip: { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) },
	})
	return true
}

/** Captures an open page to `file`. Returns what the page lacks when it can't. */
async function captureShot(page: Page, shot: Shot, options: Options, file: string) {
	if (shot.selector === null) {
		await settle(page)
		await page.screenshot({ path: file, fullPage: options.full })
		return null
	}
	const element = page.locator(shot.selector).filter({ visible: true }).first()
	if ((await element.count()) === 0) return "no such element"
	if (shot.kind === "page" && options.pad === 0) {
		await element.scrollIntoViewIfNeeded()
		await settle(page)
		await element.screenshot({ path: file })
		return null
	}
	await element.evaluate(node => node.scrollIntoView({ block: "center", inline: "nearest" }))
	await settle(page)
	if (shot.kind === "page") {
		return (await captureAround(page, [element], options.pad, file)) ? null : "element went away"
	}
	const popup = await openPopup(page, element, shot.kind)
	if (popup === null) return `${shot.kind} opened nothing`
	await settle(page)
	if (shot.kind === "click") {
		await page.screenshot({ path: file })
		return null
	}
	const margin = Math.max(options.pad, HOVER_MARGIN)
	return (await captureAround(page, [element, popup], margin, file)) ? null : "popup went away"
}

async function capture(baseUrl: string, side: Side, options: Options) {
	const dir = join(options.out, "raw")
	mkdirSync(dir, { recursive: true })
	const browser =
		options.browser === "webkit"
			? await webkit.launch()
			: await chromium.launch({
					channel: "chromium",
					chromiumSandbox: false,
					args: ["--disable-dev-shm-usage"],
				})

	const captureContext = async (theme: Theme, viewportName: ViewportName) => {
		const context = await browser.newContext({
			viewport: VIEWPORTS[viewportName],
			colorScheme: theme,
		})
		await context.addInitScript(t => localStorage.setItem("theme", t), theme)
		context.setDefaultTimeout(20_000)
		const suffix = side === "current" ? "" : `-${side}`
		for (const shot of options.shots) {
			if (!isCaptured(shot, viewportName)) continue
			// A map left open while the next page loads keeps drawing, and can fill the gigabytes of
			// shared memory that Chromium has, which crashes it.
			const page = await context.newPage()
			await openPage(page, baseUrl + shot.path)
			const file = join(dir, `${shot.name}-${viewportName}-${theme}${suffix}.png`)
			const lack = await captureShot(page, shot, options, file)
			if (lack !== null) {
				const where = `${viewportName} ${theme}`
				console.log(`missing=${side} ${shot.path} ${shot.selector} (${where}: ${lack})`)
			}
			await page.close()
		}
		await context.close()
	}

	try {
		await Promise.all(
			options.themes.flatMap(theme =>
				options.viewports.map(viewport => captureContext(theme, viewport)),
			),
		)
	} finally {
		await browser.close()
	}
}

async function sameImage(a: string, b: string) {
	const [left, right] = await Promise.all([
		sharp(a).raw().toBuffer({ resolveWithObject: true }),
		sharp(b).raw().toBuffer({ resolveWithObject: true }),
	])
	return (
		left.info.width === right.info.width &&
		left.info.height === right.info.height &&
		left.data.equals(right.data)
	)
}

async function sideBySide(before: string, after: string, file: string, dark: boolean) {
	const [a, b] = await Promise.all([sharp(before).metadata(), sharp(after).metadata()])
	const gap = 24
	const head = 40
	const width = (a.width ?? 0) + (b.width ?? 0) + gap
	const height = Math.max(a.height ?? 0, b.height ?? 0) + head
	const fill = dark ? "#e5e5e5" : "#171717"
	const label = (text: string, left: number) => ({
		input: Buffer.from(
			`<svg width="200" height="${head}"><text x="8" y="26" font-family="sans-serif" font-size="20" font-weight="700" fill="${fill}">${text}</text></svg>`,
		),
		left,
		top: 0,
	})
	await sharp({
		create: { width, height, channels: 3, background: dark ? "#141414" : "#f5f5f5" },
	})
		.composite([
			label("Before", 0),
			label("After", (a.width ?? 0) + gap),
			{ input: before, left: 0, top: head },
			{ input: after, left: (a.width ?? 0) + gap, top: head },
		])
		.png()
		.toFile(file)
}

async function compare(options: Options, before: string) {
	const raw = join(options.out, "raw")
	const pairs = join(options.out, "compare")
	mkdirSync(pairs, { recursive: true })
	const names = [
		...new Set(readdirSync(raw).map(file => file.replace(/-(before|after)\.png$/, ""))),
	].sort()
	const changed: string[] = []
	const identical: string[] = []
	const unpaired: string[] = []
	for (const name of names) {
		const left = join(raw, `${name}-before.png`)
		const right = join(raw, `${name}-after.png`)
		if (!existsSync(left) || !existsSync(right)) {
			unpaired.push(name)
			continue
		}
		if (await sameImage(left, right)) {
			identical.push(name)
			continue
		}
		const file = join(pairs, `${name}.png`)
		await sideBySide(left, right, file, name.includes("-dark"))
		changed.push(file)
	}
	const index = [
		`# Screenshots`,
		``,
		`Before: \`${before}\`. After: this checkout.`,
		``,
		`## Changed (${changed.length})`,
		...changed.map(file => `- ${file}`),
		``,
		`## Identical (${identical.length})`,
		...identical.map(name => `- ${name}`),
		``,
		`## Only on one side (${unpaired.length})`,
		...unpaired.map(name => `- ${name}`),
		``,
	].join("\n")
	writeFileSync(join(options.out, "index.md"), index)
	for (const file of changed) console.log(`changed=${file}`)
	console.log(`identical=${identical.length}`)
	if (unpaired.length > 0) console.log(`unpaired=${unpaired.join(",")}`)
	console.log(`index=${join(options.out, "index.md")}`)
}

function writeCurrentIndex(options: Options) {
	const raw = join(options.out, "raw")
	const files = existsSync(raw)
		? readdirSync(raw)
				.filter(file => file.endsWith(".png"))
				.sort()
				.map(file => join(raw, file))
		: []
	const index = [
		"# Screenshots",
		"",
		"Captured from this checkout (`--current`).",
		"",
		`## Shots (${files.length})`,
		...files.map(file => `- ${file}`),
		"",
	].join("\n")
	writeFileSync(join(options.out, "index.md"), index)
	for (const file of files) console.log(`shot=${file}`)
	console.log(`index=${join(options.out, "index.md")}`)
}

async function captureCheckout(checkout: string, side: Side, options: Options) {
	const runId = `shots-${side}-${stamp}`
	console.log(`step=capturing ${side}`)
	try {
		await capture(launch(checkout, runId), side, options)
	} finally {
		stop(checkout, runId)
	}
}

async function captureRef(ref: string, options: Options) {
	const sha = git(["rev-parse", "--verify", `${ref}^{commit}`])
	const checkout = join("/tmp/codz-shots-worktrees", stamp)
	console.log(`base=${ref} (${sha.slice(0, 8)})`)
	try {
		git(["worktree", "add", "--detach", checkout, sha])
		console.log("step=installing base dependencies")
		execFileSync("bun", ["install", "--frozen-lockfile"], { cwd: checkout, stdio: "ignore" })
		await captureCheckout(checkout, "before", options)
	} finally {
		if (existsSync(checkout)) {
			git(["worktree", "remove", "--force", checkout])
			rmSync(checkout, { recursive: true, force: true })
		}
	}
}

async function captureServer(url: string, options: Options) {
	console.log(`base=${url}`)
	const response = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null)
	if (!response?.ok) fail(`--base-url ${url} answered ${response?.status ?? "nothing"}`)
	console.log("step=capturing before")
	await capture(url, "before", options)
}

const options = parseArgs(process.argv.slice(2))
const stamp = `${Date.now()}`
mkdirSync(options.out, { recursive: true })
console.log(`out=${options.out}`)
if (options.viewports.includes("mobile")) {
	for (const shot of options.shots) {
		if (isCaptured(shot, "mobile")) continue
		console.log(`skipped=mobile ${shot.path} ${shot.selector} (no hover on touch)`)
	}
}

const { before } = options
switch (before.kind) {
	case "none":
		await captureCheckout(repoRoot, "current", options)
		writeCurrentIndex(options)
		break
	case "ref":
		await captureRef(before.ref, options)
		await captureCheckout(repoRoot, "after", options)
		await compare(options, before.ref)
		break
	case "server":
		await captureServer(before.url, options)
		await captureCheckout(repoRoot, "after", options)
		await compare(options, before.url)
		break
}
