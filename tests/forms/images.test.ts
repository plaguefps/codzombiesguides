import { Array as Arr, Option, String as Str } from "effect"
import { expect, test } from "vite-plus/test"
import { imageTypeOf } from "@/forms/images"

const bytesOf = (text: string) =>
	Uint8Array.from(Arr.map(Arr.fromIterable(text), Str.charCodeAt(0)), Option.getOrThrow)

test.each([
	["PNG", "\x89PNG\r\n\x1a\n\0\0", "png"],
	["JPEG", "\xff\xd8\xff\xe0\0\x10JFIF", "jpg"],
	["WebP", "RIFF\x24\0\0\0WEBPVP8 ", "webp"],
	["GIF87a", "GIF87a\x01\0", "gif"],
	["GIF89a", "GIF89a\x01\0", "gif"],
])("knows %s by its first bytes", (_, start, extension) => {
	expect(Option.map(imageTypeOf(bytesOf(start)), type => type.extension)).toEqual(
		Option.some(extension),
	)
})

test.each([
	["an SVG", '<svg xmlns="http://www.w3.org/2000/svg"/>'],
	["another RIFF file", "RIFF\x24\0\0\0WAVEfmt "],
	["a cut PNG", "\x89PNG"],
	["a page", "<!doctype html>"],
	["nothing", ""],
])("doesn't take %s for an image", (_, start) => {
	expect(imageTypeOf(bytesOf(start))).toEqual(Option.none())
})
