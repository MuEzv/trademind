const GLOSSARY: Record<string, string> = {
  Call: '看涨期权：标的涨得越多，Call 越值钱。买 Call = 看涨。',
  Put: '看跌期权：标的跌得越多，Put 越值钱。买 Put = 看跌。',
  行权价: 'Strike：期权约定的价格。Call 在标的高于行权价时有内在价值，Put 相反。',
  权利金: 'Premium：期权本身的价格。图中的成交价是每股价格，1 张合约 = 100 股，所以要 ×100。',
  到期日: 'Expiration：期权失效的日子。0DTE 指当天到期，收盘时价外的期权价值归零。',
  '0DTE': 'Zero days to expiration：当天到期的期权，时间价值消耗极快。',
  卖出开仓: '先卖出一张手上没有的期权（做空期权）。卖 Call = 看跌，卖 Put = 看涨。',
  方向判定: '比较开仓和平仓时标的价格：往你判断的方向走超过阈值（默认 0.1%）算方向对，反向超过阈值算方向错，其余算横盘。',
  SPY近似: 'SPX 是指数，免费行情没有它的 K 线，所以用几乎同步的 SPY 来画图和判定方向；行权价按约 10 倍换算。',
};

export function Term({ k, children }: { k: keyof typeof GLOSSARY | string; children?: React.ReactNode }) {
  return (
    <span className="term" title={GLOSSARY[k] ?? ''}>
      {children ?? k}
    </span>
  );
}
