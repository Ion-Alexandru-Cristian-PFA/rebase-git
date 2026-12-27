import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { IconCheck } from "@tabler/icons-react";
import { type ComponentProps, type ReactNode, useId } from "react";

export function LabeledCheckbox({
  children,
  ...props
}: Omit<ComponentProps<typeof CheckboxPrimitive.Root>, "children" | "id"> & {
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex w-fit items-center gap-2 text-body has-data-disabled:text-(--disabled)">
      <CheckboxPrimitive.Root
        className="flex size-4 shrink-0 items-center justify-center rounded-[4px] border border-field-border bg-field outline-none data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-disabled:opacity-40 focus-ring"
        id={id}
        {...props}
      >
        <CheckboxPrimitive.Indicator>
          <IconCheck aria-hidden="true" className="size-3" strokeWidth={3} />
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      <label htmlFor={id}>{children}</label>
    </div>
  );
}
