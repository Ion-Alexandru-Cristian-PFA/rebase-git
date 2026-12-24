import {
  IconAdjustmentsHorizontal,
  IconArrowAutofitHeight,
  IconLayoutColumns,
  IconLayoutRows,
  IconSpaceOff,
  IconTextWrap,
} from "@tabler/icons-react";
import type { ReactNode, RefObject } from "react";
import { Button } from "#web/components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "#web/components/ui/dropdown-menu.tsx";
import {
  IconSwitch,
  type IconToggle,
  IconToggles,
} from "#web/components/ui/icon-switch.tsx";
import { ScrollTopButton } from "#web/components/ui/scroll-top-button.tsx";
import type { DiffPreferences } from "#web/features/file-diff/hooks/use-diff-preferences.ts";

const layoutOptions = [
  { value: "unified", label: "Unified", Icon: IconLayoutRows },
  { value: "split", label: "Split", Icon: IconLayoutColumns },
] as const;

export function DiffDisplayControls({
  expanded,
  onExpand,
  preferences: prefs,
  onPreferences,
  children,
  region,
}: {
  readonly expanded: boolean;
  readonly onExpand?: ((expanded: boolean) => void) | undefined;
  readonly preferences: DiffPreferences;
  readonly onPreferences: (preferences: DiffPreferences) => void;
  readonly children?: ReactNode;
  readonly region: RefObject<HTMLElement | null>;
}) {
  const toggles: readonly IconToggle[] = [
    {
      label: "Word wrap",
      Icon: IconTextWrap,
      pressed: prefs.wrap,
      onChange: (wrap) => onPreferences({ ...prefs, wrap }),
    },
    {
      label: "Hide whitespace",
      Icon: IconSpaceOff,
      pressed: prefs.hideWhitespace,
      onChange: (hideWhitespace) => onPreferences({ ...prefs, hideWhitespace }),
    },
    ...(onExpand
      ? [
          {
            label: "Show unchanged lines",
            Icon: IconArrowAutofitHeight,
            pressed: expanded,
            onChange: onExpand,
          },
        ]
      : []),
  ];
  return (
    <fieldset
      className="@container flex h-11.75 shrink-0 items-center border-border border-b px-2"
      aria-label="Diff display controls"
    >
      <div className="flex w-full items-center gap-1">
        <div className="hidden items-center gap-1 @min-[16rem]:flex">
          <div className="hidden @min-[29rem]:block">
            <IconSwitch
              label="Diff layout"
              options={layoutOptions}
              value={prefs.split ? "split" : "unified"}
              onChange={(layout) =>
                onPreferences({ ...prefs, split: layout === "split" })
              }
            />
          </div>
          <IconToggles toggles={toggles} />
        </div>
        <div className="flex @min-[16rem]:hidden">
          <OptionsMenu toggles={toggles} />
        </div>
        <div className="ml-auto flex items-center">
          <ScrollTopButton region={region} />
          {children}
        </div>
      </div>
    </fieldset>
  );
}

function OptionsMenu({ toggles }: { readonly toggles: readonly IconToggle[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="icon-xs" variant="ghost" aria-label="View options" />
        }
      >
        <IconAdjustmentsHorizontal />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        {toggles.map(({ label, Icon, pressed, onChange }) => (
          <DropdownMenuCheckboxItem
            key={label}
            checked={pressed}
            onCheckedChange={onChange}
          >
            <Icon aria-hidden="true" />
            {label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
