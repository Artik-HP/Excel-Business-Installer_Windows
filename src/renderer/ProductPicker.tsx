import { useEffect, useState } from "react";
import type { Product } from "../shared/contracts";
import { useUI } from "./ui";

/** Поиск товара по названию, артикулу или штрихкоду: найденный товар передаётся наверх по нажатию. */
export function ProductPicker({
  label,
  onPick,
}: {
  label: string;
  onPick: (product: Product) => void;
}) {
  const { money } = useUI();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Product[]>([]);
  useEffect(() => {
    const text = query.trim();
    if (!text) {
      setFound([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      void window.storeflow
        .call<Product[]>("productSearch", { search: text })
        .then(
          (list) => live && setFound(list.filter((p) => p.active).slice(0, 12)),
        )
        .catch(() => live && setFound([]));
    }, 200);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);
  return (
    <div className="picker">
      <input
        aria-label={label}
        placeholder={label}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {!!found.length && (
        <ul className="picker-list">
          {found.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(p);
                  setQuery("");
                  setFound([]);
                }}
              >
                <code>{p.sku}</code> <span>{p.name}</span>{" "}
                <small>{money(p.price)}</small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
