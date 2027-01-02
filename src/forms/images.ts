import { Array as Arr, Option, Schema } from "effect"

/** The most images one feedback takes. */
export const MAX_IMAGES = 3

/** The Worker holds up to four copies of the images while it reads a form, in 128 MB of memory. */
const MAX_IMAGE_MEGABYTES = 5

export const MAX_IMAGE_BYTES = MAX_IMAGE_MEGABYTES * 1024 * 1024

export interface ImageType {
	readonly contentType: string
	readonly extension: string
	/** What a file of it starts with. `null` is any byte. */
	readonly signature: ReadonlyArray<number | null>
}

/** The kinds of image feedback takes. SVG isn't one, as it can carry scripts. */
const IMAGE_TYPES: ReadonlyArray<ImageType> = [
	{
		contentType: "image/png",
		extension: "png",
		signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
	},
	{ contentType: "image/jpeg", extension: "jpg", signature: [0xff, 0xd8, 0xff] },
	{
		contentType: "image/webp",
		extension: "webp",
		// "RIFF", four bytes of length, "WEBP".
		signature: [0x52, 0x49, 0x46, 0x46, null, null, null, null, 0x57, 0x45, 0x42, 0x50],
	},
	// "GIF87a" or "GIF89a".
	{ contentType: "image/gif", extension: "gif", signature: [0x47, 0x49, 0x46, 0x38, null, 0x61] },
]

/** What a file input offers to choose. */
export const ACCEPTED_IMAGES = Arr.join(
	Arr.map(IMAGE_TYPES, ({ contentType }) => contentType),
	",",
)

/** How many of a file's first bytes tell what it is. WebP takes the most. */
export const SIGNATURE_BYTES = 12

/** The kind of image that a file's first bytes say it is, whatever its name or type claims. */
export const imageTypeOf = (bytes: Uint8Array): Option.Option<ImageType> =>
	Arr.findFirst(IMAGE_TYPES, ({ signature }) =>
		Arr.every(signature, (byte, index) => byte === null || bytes[index] === byte),
	)

/** What the visitor reads when images can't be sent, in the form and from the server. */
export const imageProblems = {
	tooMany: `You can add up to ${MAX_IMAGES} images.`,
	tooLarge: `Images can be up to ${MAX_IMAGE_MEGABYTES} MB each.`,
	unreadable: "We couldn't read one of your images. Please remove it and add it again.",
	notAnImage: "Only PNG, JPEG, WebP and GIF images can be added.",
}

/** The bytes of an image that can be sent. */
export const ImageBytes = Schema.Uint8Array.pipe(
	Schema.check(
		Schema.makeFilter(bytes => bytes.byteLength <= MAX_IMAGE_BYTES || imageProblems.tooLarge),
		Schema.makeFilter(bytes => Option.isSome(imageTypeOf(bytes)) || imageProblems.notAnImage),
	),
)
