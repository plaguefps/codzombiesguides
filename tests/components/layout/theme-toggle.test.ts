import { it } from "@effect/vitest"
import { Effect } from "effect"
import { HtmlScene } from "effect/ui/html/testing"
import { describe, expect } from "vite-plus/test"
import { ThemeToggle } from "@/components/layout/theme-toggle"
import { ToggleTheme } from "@/theme"
import { button } from "../../locators"

describe("ThemeToggle", () => {
	it.effect("toggles on T and on a click", () =>
		Effect.gen(function* () {
			const scene = yield* HtmlScene.make(ThemeToggle, { inMenu: false })
			scene.fireDocument("keydown", { key: "t" }).expectExact(ToggleTheme.make({ fade: true }))
			scene.resolve(ToggleTheme, undefined)
			scene.click(button(/^Toggle Theme/)).expectExact(ToggleTheme.make({ fade: true }))
			scene.resolve(ToggleTheme, undefined)
		}),
	)

	it.effect(
		"leaves T to the header's toggle in the mobile menu, and skips the fade that unblurs the page",
		() =>
			Effect.gen(function* () {
				const scene = yield* HtmlScene.make(ThemeToggle, { inMenu: true })
				expect(scene.subscriptions).toEqual([])
				scene.click(button("Toggle Theme")).expectExact(ToggleTheme.make({ fade: false }))
				scene.resolve(ToggleTheme, undefined)
			}),
	)
})
