import { cn } from "cn"
import { Schema } from "effect"
import { Command, UiSchema } from "effect/ui"
import { Html, HtmlSubscription } from "effect/ui/html"
import { Moon, Sun } from "lucide"
import { Icon } from "@/components/icons/icon"
import { TooltipShortcut } from "@/components/tooltip-shortcut"
import { Button } from "@/components/ui/button"
import { Tooltip } from "@/components/ui/tooltip"
import { ToggleTheme } from "@/theme"

const ThemeToggleMessage = UiSchema.TaggedEnum({ Toggled: {} })

export const ThemeToggle = Html.component({
	name: "ThemeToggle",
	props: Schema.Struct({
		/** For the mobile menu's copy, which leaves T to the header's and switches without a fade. */
		inMenu: Schema.Boolean,
		class: Schema.optional(Schema.String),
	}),
	model: Schema.Null,
	message: ThemeToggleMessage,
}).make({
	init: () => null,
	update: $ => $.run(ToggleTheme.make({ fade: !$.props.inMenu }).pipe(Command.asNoop)),
	subscriptions: ({ props }) => [
		!props.inMenu &&
			HtmlSubscription.shortcuts([{ key: "t", message: ThemeToggleMessage.Toggled() }]),
	],
	view: h =>
		h.div.class(cn("flex w-fit p-0.5", h.props.class)).children(
			Tooltip(h, {
				trigger: Button(h, { variant: "outline", size: "icon", class: cn("cursor-pointer") })
					.attr(
						"aria-label",
						h.props.inMenu ? "Toggle Theme" : "Toggle Theme; keyboard shortcut is T",
					)
					.on("click", ThemeToggleMessage.Toggled())
					.children(
						Icon(h, Sun, cn("hidden size-4 dark:block")),
						Icon(h, Moon, cn("size-4 dark:hidden")),
					),
				content: h.props.inMenu
					? "Toggle Theme"
					: TooltipShortcut(h, { label: "Toggle Theme", keys: "T" }),
			}),
		),
})
