import { useEffect, useRef } from 'react';
import type { ChargeType, TaxRate } from '../../shared/claimAmounts.ts';
import ClaimOptions, { ClaimChargeOptions } from './ClaimOptions';
import './ItemClaimForm.css';

const taxOptions = [
  { value: 0, label: '加算なし' },
  { value: 8, label: '軽減税率' },
  { value: 10, label: '標準税率' },
] as const;

export type ItemRow = {
  id: number;
  name: string;
  amount: string;
  chargeType: ChargeType;
  taxRate: TaxRate;
};

type ItemClaimFormProps = {
  rows: ItemRow[];
  onChange: (rows: ItemRow[]) => void;
  onAdd: () => number;
};

export default function ItemClaimForm({ rows, onChange, onAdd }: ItemClaimFormProps) {
  // 追加した行のIDと商品名欄を記録し、再描画が終わってから正しい行にフォーカスを移せるようにする。
  const focusId = useRef<number | null>(null);
  const inputs = useRef(new Map<number, HTMLInputElement>());

  useEffect(() => {
    // 追加した行にフォーカスを移し、続けて商品名を入力できるようにする。
    if (focusId.current === null) return;
    inputs.current.get(focusId.current)?.focus();
    focusId.current = null;
  }, [rows]);

  // 編集内容を該当する行だけに反映し、他の商品の入力を保持する。
  function updateRow(id: number, changes: Partial<Omit<ItemRow, 'id'>>) {
    onChange(rows.map((row) => row.id === id ? { ...row, ...changes } : row));
  }

  return (
    <div className="panel claim-panel">
      <div className="claim-panel__heading">
        <h2>商品明細</h2>
      </div>
      <div className="item-claim__list">
        {rows.map((row, index) => (
          <div
            key={row.id}
            className="item-claim__row"
            data-empty={!row.name.trim() && !row.amount}
            role="group"
            aria-label={'商品 ' + (index + 1)}
          >
            <label className="field">
              商品名
              <input
                ref={(input) => {
                  if (input) inputs.current.set(row.id, input);
                  else inputs.current.delete(row.id);
                }}
                value={row.name}
                placeholder="例：食パン"
                onChange={(event) => updateRow(row.id, { name: event.currentTarget.value })}
              />
            </label>
            <label className="field">
              金額（円）
              <input
                type="text"
                inputMode="numeric"
                value={row.amount}
                placeholder="0"
                onChange={(event) => updateRow(row.id, { amount: event.currentTarget.value })}
              />
            </label>
            <ClaimChargeOptions
              value={row.chargeType}
              onChange={(chargeType) => updateRow(row.id, { chargeType })}
            />
            <ClaimOptions
              label={
                <>
                  税率加算
                  <span className="item-claim__tax-note">
                    ※税込金額は「加算なし」を選択
                  </span>
                </>
              }
              options={taxOptions}
              value={row.taxRate}
              onChange={(taxRate) => updateRow(row.id, { taxRate })}
            />
            <button
              className="item-claim__remove"
              type="button"
              aria-label={row.name.trim() ? row.name.trim() + 'を削除' : '商品 ' + (index + 1) + 'を削除'}
              onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
            >
              削除
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="item-claim__add"
        onClick={() => {
          focusId.current = onAdd();
        }}
      >
        ＋ 追加
      </button>
    </div>
  );
}
