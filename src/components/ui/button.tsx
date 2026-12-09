import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap font-medium transition-[transform,background-color,color,box-shadow,opacity] duration-300 ease-[var(--ease-spring)] active:scale-[0.96] disabled:pointer-events-none disabled:opacity-45 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-accent text-accent-ink shadow-[0_0.3em_1em_rgb(255_84_0/0.25)] hover:-translate-y-0.5 hover:shadow-[0_0.5em_1.4em_rgb(255_84_0/0.32)]",
        ink: "bg-ink text-paper hover:-translate-y-0.5 hover:shadow-lift",
        outline: "border border-line-strong bg-transparent text-ink hover:border-ink/40 hover:bg-paper-2",
        ghost: "bg-transparent text-ink-2 hover:bg-paper-3/70 hover:text-ink",
        soft: "bg-paper-2 text-ink hover:bg-paper-3",
        danger: "bg-danger text-white hover:-translate-y-0.5",
        "danger-ghost": "text-danger hover:bg-danger/10",
      },
      size: {
        sm: "h-8 rounded-full px-3 text-[13px]",
        md: "h-10 rounded-full px-4.5 text-sm",
        lg: "h-12 rounded-full px-6 text-[15px]",
        icon: "size-9 rounded-full",
        "icon-sm": "size-8 rounded-full",
      },
    },
    defaultVariants: { variant: "outline", size: "md" },
  },
);

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, type = "button", ...props }, ref) => (
  <button ref={ref} type={type} className={cn(buttonVariants({ variant, size }), className)} {...props} />
));
Button.displayName = "Button";

export { buttonVariants };
