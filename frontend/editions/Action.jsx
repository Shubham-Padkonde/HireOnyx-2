// Local React adaptation of shadcn/ui's button.tsx (MIT, see NOTICES).
import { Root as Slot } from '@radix-ui/react-slot';
import { cva } from 'class-variance-authority';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
const buttonVariants = cva('sh-action', {
  variants: {
    variant: {default:'solid', outline:'line', ghost:'bare', destructive:'danger'},
    size: {default:'standard', sm:'compact', lg:'large', icon:'square'}
  },
  defaultVariants:{variant:'default', size:'default'}
});
export function Action({className,variant='default',size='default',asChild=false,...props}){
 const Comp=asChild?Slot:'button';
 return <Comp data-slot="button" data-variant={variant} data-size={size}
   className={twMerge(clsx(buttonVariants({variant,size}),className))} {...props}/>;
}
