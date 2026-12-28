import { runMain } from "@effect/platform-bun/BunRuntime"
import { layer as BunServicesLayer } from "@effect/platform-bun/BunServices"
import {
	pipe,
	Clock,
	Effect,
	FileSystem,
	HashSet,
	Path,
	Predicate,
	Schema,
	SynchronizedRef,
	Array as Arr,
	String as Str,
	Record as Rec,
	Result,
} from "effect"
import sharp from "sharp"
import { walkImageFiles } from "@/scripts/image-file-walk"
import { EXCLUDED_FROM_IMAGE_PATH_TYPES } from "@/scripts/image-variant-policy"
import { toPascalCase } from "@/utils/format"
import {
	isVariantImagePath,
	VARIANT_WIDTHS_LIST,
	variantWebPath,
	type ImageVariantMetadata,
} from "@/utils/images/image-variant-paths"

export class ImageMetadataError extends Schema.TaggedError<
	ImageMetadataError,
	{ readonly brand: unique symbol }
>()("ImageMetadataError", {
	message: Schema.String,
	cause: Schema.Defect(),
}) {}

const listTopLevelDirs = Effect.fn("listTopLevelDirsEffect")(function* (publicDir: string) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const files = yield* fs.readDirectory(publicDir)

	return yield* Effect.forEach(
		files,
		file =>
			Effect.gen(function* () {
				const filePath = path.join(publicDir, file)
				const stat = yield* fs.stat(filePath)

				if (stat.type === "Directory") return file

				return null
			}),
		{ concurrency: "unbounded" },
	).pipe(
		Effect.map(files =>
			Arr.flatMap(files, file =>
				Predicate.isNotNull(file) && !HashSet.has(EXCLUDED_FROM_IMAGE_PATH_TYPES, file)
					? [file]
					: [],
			),
		),
	)
})

/** The size a browser draws the image at, after EXIF orientation. */
const imageSize = Effect.fnUntraced(function* (publicDir: string, webPath: string) {
	const path = yield* Path.Path

	const metadata = yield* Effect.tryPromise({
		try: () => sharp(path.join(publicDir, Str.slice(1)(webPath))).metadata(),
		catch: cause =>
			ImageMetadataError.make({
				message: `Failed to read base image dimensions: ${webPath}`,
				cause,
			}),
	})

	return metadata.autoOrient
})

const buildImageVariants = Effect.fnUntraced(function* (
	basePaths: readonly string[],
	existingPaths: HashSet.HashSet<string>,
	publicDir: string,
) {
	const entries = yield* Effect.forEach(
		basePaths,
		basePath =>
			Effect.gen(function* () {
				const widths = Arr.filter(VARIANT_WIDTHS_LIST, width =>
					HashSet.has(existingPaths, variantWebPath(basePath, width)),
				)

				if (widths.length === 0) return null

				const { width } = yield* imageSize(publicDir, basePath)

				return [basePath, { sourceWidth: width, widths }] satisfies [string, ImageVariantMetadata]
			}),
		{ concurrency: 16 },
	)

	return Rec.fromEntries(Arr.filter(entries, Predicate.isNotNull))
})

function generateTypeForDir(typeName: string, imagePaths: string[]) {
	if (imagePaths.length === 0) {
		return `export type ${typeName} = never;\n`
	}

	const literals = Arr.map(imagePaths, p => `'${Str.replace(/'/g, "\\'")(p)}'`)

	return `export type ${typeName} =\n  ${Arr.join(literals, " |\n  ")};\n`
}

/** Content images take their sizes from the guide compiler. */
const contentImageSizesObject = Effect.fnUntraced(function* (
	contentPaths: ReadonlyArray<string>,
	publicDir: string,
) {
	const lines = yield* Effect.forEach(
		[...contentPaths].sort((a, b) => Str.localeCompare(b)(a)),
		webPath =>
			Effect.map(
				imageSize(publicDir, webPath),
				({ width, height }) => `  '${Str.replace(/'/g, "\\'")(webPath)}': [${width}, ${height}],`,
			),
		{ concurrency: 16 },
	)

	return `export const CONTENT_IMAGE_SIZES = {\n${Arr.join(lines, "\n")}\n} as const satisfies Record<string, readonly [width: number, height: number]>\n`
})

function generateImageVariantsObject(variantMap: Record<string, ImageVariantMetadata>) {
	const entries = Rec.toEntries(variantMap).sort(([a], [b]) => Str.localeCompare(b)(a))

	if (entries.length === 0) {
		return "export const IMAGE_VARIANTS = {} as const satisfies Record<string, ImageVariantMetadata>\n"
	}

	const lines = Arr.map(entries, ([basePath, { sourceWidth, widths }]) => {
		const widthList = pipe(widths, Arr.map(String), Arr.join(", "))

		return `  '${Str.replace(/'/g, "\\'")(basePath)}': { sourceWidth: ${sourceWidth}, widths: [${widthList}] },`
	})

	return `export const IMAGE_VARIANTS = {\n${Arr.join(lines, "\n")}\n} as const satisfies Record<string, ImageVariantMetadata>\n`
}

function isRootWebPath(webPath: string): boolean {
	return !pipe(webPath, Str.slice(1), Str.includes("/"))
}

/** @param cwd - Workspace root (must contain `public/` when run). */
export const generateImagePaths = Effect.fn("generateImagePaths")(function* (
	cwd: string = process.cwd(),
) {
	const fs = yield* FileSystem.FileSystem
	const path = yield* Path.Path
	const publicDir = path.join(cwd, "public")
	const outFile = path.join(cwd, "src/types", "generated", "image-paths.gen.ts")
	const variantsOutFile = path.join(cwd, "src/types", "generated", "image-variants.gen.ts")

	const contentSizesOutFile = path.join(cwd, "src/types/generated/content-image-sizes.gen.ts")

	const exists = yield* fs.exists(publicDir)

	if (!exists) return yield* Effect.fail(`Public directory does not exist: ${publicDir}`)

	const startTime = yield* Clock.currentTimeMillis

	const allWebPaths = yield* walkImageFiles(publicDir, {
		format: "web",
		includeVariants: true,
	})

	const existingPaths = HashSet.fromIterable(allWebPaths)
	const basePaths = Arr.filter(allWebPaths, webPath => !isVariantImagePath(webPath))
	const rootWebPaths = Arr.filter(basePaths, isRootWebPath).sort()

	const topDirs = yield* listTopLevelDirs(publicDir)
	const totalImages = yield* SynchronizedRef.make(0)

	const perDir = yield* Effect.forEach(
		topDirs,
		dir =>
			Effect.gen(function* () {
				const prefix = `/${dir}/`
				const webPaths = Arr.filter(basePaths, webPath => Str.startsWith(prefix)(webPath)).sort()
				yield* SynchronizedRef.update(totalImages, n => n + webPaths.length)

				return {
					dir,
					typeName: `${toPascalCase(dir)}ImagePath`,
					imagePaths: webPaths,
				}
			}),
		{ concurrency: "unbounded" },
	).pipe(Effect.map(results => results.sort((a, b) => Str.localeCompare(b.dir)(a.dir))))

	const [contentPaths, sitePaths] = Arr.partition(basePaths, webPath =>
		Str.startsWith("/content/")(webPath) ? Result.succeed(webPath) : Result.fail(webPath),
	)

	const variantMap = yield* buildImageVariants(sitePaths, existingPaths, publicDir)
	const contentSizes = yield* contentImageSizesObject(contentPaths, publicDir)

	const durationMs = yield* Clock.currentTimeMillis.pipe(
		Effect.map(now => (now - startTime).toFixed(0)),
	)

	const lines: string[] = []
	lines.push(`/**
 * THIS FILE IS AUTO-GENERATED.
 * Run 'generate:image:paths' to regenerate.
 */\n`)
	lines.push("/** Union of images located directly in `/public (root)` */\n")
	lines.push(generateTypeForDir("RootImagePath", rootWebPaths))

	for (const item of perDir) {
		lines.push(`/** Union of images in \`/${item.dir}\` */\n`)
		lines.push(generateTypeForDir(item.typeName, item.imagePaths))
	}

	const allTypeNames = ["RootImagePath", ...Arr.map(perDir, g => g.typeName)]
	lines.push(
		`/** Union of all generated image path types */\nexport type ImagePaths = ${Arr.join(allTypeNames, " | ")};\n`,
	)

	const generated = Arr.join(lines, "\n")

	const variantLines: string[] = []
	variantLines.push(`/**
 * THIS FILE IS AUTO-GENERATED.
 * Run 'generate:image:paths' to regenerate.
 */\n`)
	variantLines.push(
		"import type { ImageVariantMetadata } from '@/utils/images/image-variant-paths'\n",
	)
	variantLines.push(
		"/** Base image widths and available variants. Absent key = no variants (use base src only). */\n",
	)
	variantLines.push(generateImageVariantsObject(variantMap))

	const contentSizeLines = [
		`/**
 * THIS FILE IS AUTO-GENERATED.
 * Run 'generate:image:paths' to regenerate.
 */\n`,
		"/** The size of every `/content` image. Build only: do not import it in client code. */\n",
		contentSizes,
	]

	const outDir = path.dirname(outFile)
	const outDirExists = yield* fs.exists(outDir)

	if (!outDirExists) {
		yield* fs.makeDirectory(outDir, { recursive: true })
	}

	yield* fs.writeFileString(outFile, generated)
	yield* fs.writeFileString(variantsOutFile, Arr.join(variantLines, "\n"))
	yield* fs.writeFileString(contentSizesOutFile, Arr.join(contentSizeLines, "\n"))
	yield* Effect.log(`Wrote generated types to: ${outFile}`)
	yield* Effect.log(`Wrote variant manifest to: ${variantsOutFile}`)
	yield* Effect.log(`Wrote content image sizes to: ${contentSizesOutFile}`)
	yield* Effect.log(
		`directories_scanned=${topDirs.length}, total_images=${yield* SynchronizedRef.get(totalImages)}, variant_entries=${Rec.keys(variantMap).length}, duration=${durationMs}ms`,
	)
	yield* Effect.forEach(
		perDir,
		item =>
			Effect.log(`- /${item.dir}: ${item.imagePaths.length} image(s) -> type ${item.typeName}`),
		{ concurrency: "unbounded" },
	)

	yield* Effect.log(`- / (root): ${rootWebPaths.length} image(s) -> type RootImagePath`)
})

if (import.meta.main) {
	generateImagePaths(process.cwd()).pipe(Effect.provide(BunServicesLayer), runMain)
}
