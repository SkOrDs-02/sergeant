/** @status Active */
import { createContext, useContext, type ReactNode } from "react";
import { cn } from "../../lib/ui/cn";

const CardGroupContext = createContext(false);

/** Чи стоїть картка всередині `CardGroup`: тоді вона рядок, а не панель. */
export function useInCardGroup(): boolean {
  return useContext(CardGroupContext);
}

/**
 * Кілька однорівневих розділів однією панеллю з роздільниками замість
 * стосу окремих карток із великими проміжками.
 *
 * AI-CONTEXT: на «Плані» Фініка кожен пункт («Можливі підписки»,
 * «Підписки», «Ліміти», «Цілі») був окремою карткою тієї ж ваги, що й
 * ключовий показник, тож навігація виглядала важливою, як підсумок місяця
 * (слоп-аудит 2026-12, F45, F75; рішення власника 2026-12-15 братися за
 * ієрархію карток). `Card` усередині групи стає прозорим рядком із
 * роздільником зверху; `-mt-px` ховає роздільник першого рядка під край
 * панелі, тож порядок і наявність розділів можуть змінюватись.
 */
export function CardGroup({
  children,
  className,
  ...rest
}: {
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <div
      className={cn("rounded-panel bg-panel overflow-hidden", className)}
      {...rest}
    >
      <div className="-mt-px">
        <CardGroupContext.Provider value>{children}</CardGroupContext.Provider>
      </div>
    </div>
  );
}

/**
 * Межа групи: усе всередині знову бачить звичайні картки.
 *
 * AI-CONTEXT: контекст React проходить до всіх нащадків і крізь портали,
 * тож без межі рядком ставала б і форма «Додати підписку» всередині
 * розділу, і картка в шторці (ревю PR #1912). Рядком має бути лише сам
 * розділ: `Card` у групі обгортає свій вміст цією межею, а розділ, що не є
 * `Card`, ставить її сам навколо вмісту й оверлеїв.
 */
export function CardGroupExit({ children }: { children: ReactNode }) {
  return (
    <CardGroupContext.Provider value={false}>
      {children}
    </CardGroupContext.Provider>
  );
}

/** Класи панелі, яку `CardGroup` перетворює на рядок. */
export const CARD_IN_GROUP_CLASSES =
  "bg-transparent rounded-none border-t border-line";
