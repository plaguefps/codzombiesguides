import type { Guide } from "@/guides/guide"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { Array as Arr, Schema, String as Str } from "effect"
import { compileGuide } from "@/guides/compile"
import { GuideIslands } from "@/guides/vocabulary"

const CONTENT = join(process.cwd(), "src/content")

/** Every guide, compiled as the build does it. `name` is its path under `src/content`. */
export const corpus = Arr.map(
	Arr.filter(readdirSync(CONTENT, { recursive: true, encoding: "utf8" }), Str.endsWith(".md")),
	file => {
		const name = Str.replace(/\.md$/, "")(file)
		const source = readFileSync(join(CONTENT, file), "utf8")

		return { name, source, guide: compileGuide(source, name) }
	},
)

const isLink = Schema.is(Schema.TaggedStruct("Link", { url: Schema.String }))

const isImage = Schema.is(GuideIslands.Image)

/** Everything of a kind in a guide, which is plain data, so reading its JSON finds it wherever it sits. */
const allIn = <A>(
	{ document, carousels }: Pick<Guide, "document" | "carousels">,
	is: (value: unknown) => value is A,
) => {
	const found: Array<A> = []

	JSON.parse(JSON.stringify([document, carousels]), (_, value) => {
		if (is(value)) found.push(value)

		return value
	})

	return found
}

type Entry = (typeof corpus)[number]

/** Every link in a guide, as it is written. */
export const linksOf = ({ guide }: Entry) => Arr.map(allIn(guide, isLink), ({ url }) => url)

/** Every image in a guide, the slides of its carousels included. */
export const imagesOf = ({ guide }: Entry) => allIn(guide, isImage)
