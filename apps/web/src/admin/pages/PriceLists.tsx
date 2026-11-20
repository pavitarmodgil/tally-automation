/** Item × price-list grid with inline editing (empty = base price). */
import { useState } from "react";
import { parseRupees, toDecimalString } from "@tally/core";
import { Button, useToast } from "../../components/ui.tsx";
import { post, put } from "../../lib/api.ts";
import { Loaded, PageHeader, errorText, rupees, useLoad } from "../lib.tsx";
import type { Item } from "./Catalog.tsx";

interface PriceList {
  id: string;
  name: string;
  prices: Record<string, number>;
}

export function PriceListsPage() {
  const toast = useToast();
  const lists = useLoad<{ priceLists: PriceList[] }>("/api/admin/price-lists");
  const items = useLoad<{ items: Item[] }>("/api/admin/items");
  const [name, setName] = useState("");
  const save = async (list: PriceList, item: Item, value: string) => {
    try {
      const current = list.prices[item.id];
      const next = value.trim() === "" ? null : parseRupees(value);
      if ((next ?? undefined) === current) return;
      await put(`/api/admin/price-lists/${list.id}/prices`, { [item.id]: next });
      toast(
        `${list.name}: ${item.displayName} ${next === null ? "uses the base price" : `= ${rupees(next)}`}`,
      );
      lists.reload();
    } catch (e) {
      toast(errorText(e), "bad");
    }
  };
  return (
    <>
      <PageHeader title="Price lists">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            void post("/api/admin/price-lists", { name })
              .then(() => {
                setName("");
                lists.reload();
              })
              .catch((err: unknown) => toast(errorText(err), "bad"));
          }}
        >
          <label htmlFor="pl-name" className="sr-only">
            New price list
          </label>
          <input
            id="pl-name"
            className="input"
            placeholder="New list, e.g. HoReCa"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
          <Button type="submit">Add list</Button>
        </form>
      </PageHeader>
      <p className="small muted" style={{ marginBottom: 12 }}>
        Prices are before GST. Leave a cell empty to use the item's base price. Customer-specific
        prices win over lists.
      </p>
      <Loaded state={lists}>
        {(l) => (
          <Loaded state={items}>
            {(it) => (
              <div className="table-wrap">
                <table className="data">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th className="num">Base</th>
                      {l.priceLists.map((p) => (
                        <th key={p.id} className="num">
                          {p.name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {it.items.map((i) => (
                      <tr key={i.id}>
                        <td>{i.displayName}</td>
                        <td className="num money">{rupees(i.basePricePaise)}</td>
                        {l.priceLists.map((p) => (
                          <td key={p.id} className="num">
                            <input
                              className="input cell-input"
                              aria-label={`${p.name} price for ${i.displayName}`}
                              inputMode="decimal"
                              placeholder={toDecimalString(i.basePricePaise)}
                              defaultValue={
                                p.prices[i.id] !== undefined ? toDecimalString(p.prices[i.id]!) : ""
                              }
                              onBlur={(e) => void save(p, i, e.target.value)}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Loaded>
        )}
      </Loaded>
    </>
  );
}
