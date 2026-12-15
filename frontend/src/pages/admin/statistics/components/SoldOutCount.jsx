import { formatNumber, formatPercent } from '../utils/statisticsFormatter';

export default function SoldOutCount({ sold = 0, total = 0 }) {
  return <span className="whitespace-nowrap tabular-nums">
    {formatNumber(sold)}/{formatNumber(total)} suất ({formatPercent(total > 0 ? sold * 100 / total : 0, 1)})
  </span>;
}
