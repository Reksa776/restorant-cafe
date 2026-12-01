import * as React from "react"
import { Input as InputPrimitive } from "@base-ui/react/input"

import { cn } from "@/lib/utils"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "h-10 w-full min-w-0 rounded-[10px] border border-[#DDD5C7] bg-[#FFFDF9] px-3 py-1.5 text-base text-[#1F1B18] transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-[#A69B8E] focus-visible:border-[#B08D57] focus-visible:ring-3 focus-visible:ring-[#B08D57]/18 disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-[#F4EFE6] disabled:opacity-60 aria-invalid:border-[#A8443E] aria-invalid:ring-3 aria-invalid:ring-[#A8443E]/15 md:text-sm dark:bg-input/30 dark:disabled:bg-input/80",
        className
      )}
      {...props}
    />
  )
}

export { Input }
