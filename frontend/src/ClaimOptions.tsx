import { useId , type ReactNode } from 'react';
import type { ChargeType } from '../../shared/claimAmounts.ts';

const chargeOptions = [
  { value: 'full', label: '全額請求' },
  { value: 'half', label: '折半' },
] as const;

export function ClaimChargeOptions({ value, onChange }: {
  value: ChargeType;
  onChange: (value: ChargeType) => void;
}) {
  return <ClaimOptions label="請求方法" options={chargeOptions} value={value} onChange={onChange} />;
}

type ClaimOptionsProps<T extends string | number> = {
  label: ReactNode;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
};

export default function ClaimOptions<T extends string | number>({
  label, options, value, onChange,
}: ClaimOptionsProps<T>) {
  // 行ごとにラジオの名前を分け、ある商品の選択が別の商品の選択に影響しないようにする。
  const groupName = useId();

  return (
    <fieldset className="claim-option-group">
      <legend>{label}</legend>
      <div className="claim-option-list">
        {options.map((option) => (
          <label key={option.value} className="claim-option">
            <input
              type="radio"
              name={groupName}
              value={option.value}
              checked={option.value === value}
              onChange={() => onChange(option.value)}
            />
            <span className="claim-option__label">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
