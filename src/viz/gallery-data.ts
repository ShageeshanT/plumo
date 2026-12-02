// Synthetic widgets for design/viz.html: every chart kind at realistic sizes, the
// sample dashboard's own data, and the edge cases charts must survive.
import type { CellValue, ColumnKind, QueryResult, Widget } from '../types';

export type Width = 'full' | 'half' | 'third';

export interface Example {
  widget: Widget;
  result: QueryResult;
  width: Width;
  height?: number;
}

export function widget(fields: Partial<Widget> & Pick<Widget, 'type' | 'title'>): Widget {
  return {
    id: fields.title,
    subtitle: null,
    sql: '',
    trend_sql: null,
    x: null,
    y: [],
    series: null,
    detail: null,
    compare: null,
    target: null,
    highlight: 'none',
    headline: null,
    body: null,
    format: 'auto',
    currency: null,
    size: 'md',
    ...fields,
  };
}

export const table = (columns: string[], types: ColumnKind[], rows: CellValue[][]): QueryResult => ({
  columns,
  types,
  rows,
  truncated: false,
});

/** A repeatable pseudo-random sequence, so the gallery looks the same on every load. */
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const month = (year: number, m: number) => `${year}-${String(m + 1).padStart(2, '0')}-01`;
const day = (start: string, offset: number) =>
  new Date(Date.parse(start) + offset * 86400000).toISOString().slice(0, 10);
const round = (v: number, step = 1) => Math.round(v / step) * step;

// The sample dashboard's arrays (design/sample-dashboard.html), in dollars.
export const SAMPLE_REVENUE = [
  73.0, 79.5, 82.4, 90.1, 103.2, 100.9, 108.6, 104.3, 116.2, 112.8, 130.0, 147.6,
];
const SAMPLE_PLAN = [82, 86, 90, 94, 100, 104, 106, 110, 114, 120, 138, 156];
const SAMPLE_SHARE = [
  [0.48, 0.37],
  [0.49, 0.37],
  [0.49, 0.36],
  [0.5, 0.36],
  [0.51, 0.35],
  [0.51, 0.35],
  [0.52, 0.34],
  [0.52, 0.34],
  [0.53, 0.33],
  [0.53, 0.33],
  [0.54, 0.33],
  [0.55, 0.32],
];
export const SAMPLE_SPARKS = {
  revenue: SAMPLE_REVENUE,
  orders: [780, 830, 850, 930, 1040, 1010, 1080, 1050, 1150, 1120, 1310, 1330],
  average: [93.6, 95.8, 96.9, 96.9, 99.2, 99.9, 100.6, 99.3, 101, 100.7, 99.2, 111],
};

export const sample: Example[] = [
  {
    width: 'full',
    height: 290,
    widget: widget({
      type: 'line',
      title: 'Revenue against plan',
      subtitle: 'Monthly, 2024',
      x: 'month',
      y: ['revenue'],
      target: 'plan',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['month', 'revenue', 'plan'],
      ['date', 'number', 'number'],
      SAMPLE_REVENUE.map((v, i) => [month(2024, i), v * 1000, SAMPLE_PLAN[i] * 1000]),
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'hbar',
      title: 'Revenue by region',
      subtitle: 'Share of 2024 revenue',
      x: 'region',
      y: ['revenue'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['region', 'revenue'],
      ['text', 'number'],
      [
        ['North', 418260],
        ['South', 324636],
        ['East', 287178],
        ['West', 218526],
      ],
    ),
  },
  {
    width: 'half',
    height: 222,
    widget: widget({
      type: 'stacked_bar',
      title: 'Revenue by channel',
      subtitle: 'Monthly, 2024',
      x: 'month',
      y: ['revenue'],
      series: 'channel',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['month', 'channel', 'revenue'],
      ['date', 'text', 'number'],
      SAMPLE_REVENUE.flatMap((v, i) => {
        const online = v * SAMPLE_SHARE[i][0];
        const retail = v * SAMPLE_SHARE[i][1];
        return [
          [month(2024, i), 'Online', online * 1000],
          [month(2024, i), 'Retail', retail * 1000],
          [month(2024, i), 'Wholesale', (v - online - retail) * 1000],
        ];
      }),
    ),
  },
];

function walk(seed: number, count: number, start: number, drift: number, noise: number) {
  const next = random(seed);
  let value = start;
  return Array.from({ length: count }, () => (value += drift + (next() - 0.5) * noise));
}

const regions = ['North', 'South', 'East', 'West'];

export const lines: Example[] = [
  {
    width: 'half',
    widget: widget({
      type: 'line',
      title: 'Revenue by region',
      subtitle: 'Monthly, 2023 to 2024',
      x: 'month',
      y: ['revenue'],
      series: 'region',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['month', 'region', 'revenue'],
      ['date', 'text', 'number'],
      regions.flatMap((region, r) =>
        walk(10 + r, 24, 40000 - r * 7000, 900 - r * 150, 5000).map((v, i) => [
          month(2023 + Math.floor(i / 12), i % 12),
          region,
          round(v, 10),
        ]),
      ),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'area',
      title: 'Orders through the year',
      subtitle: 'Monthly, 2024',
      x: 'month',
      y: ['orders'],
      format: 'integer',
    }),
    result: table(
      ['month', 'orders'],
      ['date', 'number'],
      [710, 760, 740, 995, 1075, 1044, 1082, 1030, 1230, 1160, 1324, 1330].map((v, i) => [month(2024, i), v]),
    ),
  },
  {
    width: 'full',
    height: 260,
    widget: widget({
      type: 'line',
      title: 'Daily sessions',
      subtitle: '540 days, one point per day',
      x: 'day',
      y: ['sessions', 'signups'],
      format: 'integer',
    }),
    result: (() => {
      const next = random(7);
      const trend = walk(3, 540, 4200, 2.2, 160);
      return table(
        ['day', 'sessions', 'signups'],
        ['date', 'number', 'number'],
        trend.map((v, i) => {
          const weekday = (i + 3) % 7;
          const sessions = round(v * (weekday >= 5 ? 0.72 : 1) + next() * 300);
          return [day('2023-06-01', i), sessions, round(sessions * (0.11 + next() * 0.03))];
        }),
      );
    })(),
  },
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Support tickets',
      subtitle: 'No data for April and May',
      x: 'month',
      y: ['tickets'],
      format: 'integer',
    }),
    result: table(
      ['month', 'tickets'],
      ['date', 'number'],
      [420, 455, 398, null, null, 512, 540, 498, 520, 610, 588, 640].map((v, i) => [month(2024, i), v]),
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'line',
      title: 'Net profit',
      subtitle: 'Monthly, falls below zero in spring',
      x: 'month',
      y: ['profit', 'cash_flow'],
      format: 'currency',
      currency: 'EUR',
    }),
    result: table(
      ['month', 'profit', 'cash_flow'],
      ['date', 'number', 'number'],
      [12000, 8000, 3000, -4200, -9800, -6100, 1500, 7600, 11200, 9400, 14800, 18900].map((v, i) => [
        month(2024, i),
        v,
        round(v * 0.6 + 4000 - i * 300, 100),
      ]),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Seats in use',
      subtitle: 'Every value the same',
      x: 'week',
      y: ['seats'],
    }),
    result: table(
      ['week', 'seats'],
      ['date', 'number'],
      Array.from({ length: 10 }, (_, i) => [day('2024-01-01', i * 7), 48]),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Revenue this month',
      subtitle: 'A single row',
      x: 'month',
      y: ['revenue'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(['month', 'revenue'], ['date', 'number'], [['2024-12-01', 147600]]),
  },
  {
    width: 'half',
    widget: widget({
      type: 'line',
      title: 'Units by product line',
      subtitle: '11 product lines; the smallest fold into Other',
      x: 'month',
      y: ['units'],
      series: 'product_line',
      format: 'integer',
    }),
    result: table(
      ['month', 'product_line', 'units'],
      ['date', 'text', 'number'],
      [
        'Footwear',
        'Outerwear',
        'Bags',
        'Base layers',
        'Accessories',
        'Camping',
        'Climbing',
        'Kids',
        'Socks',
        'Gift cards',
        'Repairs',
      ].flatMap((line, k) =>
        walk(40 + k, 12, 2400 - k * 190, 25, 260).map((v, i) => [
          month(2024, i),
          line,
          Math.max(0, round(v)),
        ]),
      ),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Average order value against the long-term average',
      subtitle: 'Long series names',
      x: 'month',
      y: ['average_order_value_including_shipping_and_tax', 'trailing_twelve_month_average_order_value'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      [
        'month',
        'average_order_value_including_shipping_and_tax',
        'trailing_twelve_month_average_order_value',
      ],
      ['date', 'number', 'number'],
      [93.6, 95.8, 96.9, 96.9, 99.2, 99.9, 100.6, 99.3, 101, 100.7, 99.2, 111].map((v, i) => [
        month(2024, i),
        v,
        round(94 + i * 0.55, 0.1),
      ]),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Weekly sign-ups',
      subtitle: 'Dates stored as text',
      x: 'week_start',
      y: ['signups'],
      format: 'integer',
    }),
    result: table(
      ['week_start', 'signups'],
      ['text', 'text'],
      walk(5, 30, 220, 3, 40).map((v, i) => [day('2024-09-02', i * 7), String(round(v))]),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'area',
      title: 'Requests per hour',
      subtitle: 'Two days, hourly',
      x: 'hour',
      y: ['requests'],
      format: 'integer',
    }),
    result: table(
      ['hour', 'requests'],
      ['time', 'number'],
      Array.from({ length: 48 }, (_, i) => {
        const h = i % 24;
        const load = 300 + 900 * Math.max(0, Math.sin(((h - 6) / 24) * Math.PI * 2)) + (i % 5) * 20;
        return [
          `2024-03-${String(12 + Math.floor(i / 24)).padStart(2, '0')} ${String(h).padStart(2, '0')}:00:00`,
          round(load),
        ];
      }),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Market size',
      subtitle: 'Very large numbers',
      x: 'year',
      y: ['market_size'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['year', 'market_size'],
      ['number', 'number'],
      [1.8, 2.1, 2.3, 2.2, 2.6, 3.1, 3.4, 3.9].map((v, i) => [2017 + i, v * 1e12]),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Checkout conversion',
      subtitle: 'Percent format',
      x: 'month',
      y: ['conversion'],
      format: 'percent',
    }),
    result: table(
      ['month', 'conversion'],
      ['date', 'number'],
      [0.021, 0.023, 0.022, 0.026, 0.028, 0.027, 0.03, 0.029, 0.031, 0.033, 0.032, 0.034].map((v, i) => [
        month(2024, i),
        v,
      ]),
    ),
  },
];

const skus = Array.from({ length: 64 }, (_, i) => {
  const kinds = [
    'Trail Runner',
    'Summit Jacket',
    'Daypack',
    'Merino Base Layer',
    'Ridge Boot',
    'Camp Mug',
    'Headlamp',
  ];
  return `${kinds[i % kinds.length]} ${['Mk I', 'Mk II', 'Lite', 'Pro', 'XL', 'Kids', 'Wide', 'GTX', 'Eco'][i % 9]}`;
});

export const bars: Example[] = [
  {
    width: 'third',
    widget: widget({
      type: 'bar',
      title: 'Category performance',
      subtitle: 'Revenue, 2024; highest highlighted',
      x: 'category',
      y: ['revenue'],
      highlight: 'max',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['category', 'revenue'],
      ['text', 'number'],
      [
        ['Technology', 498000],
        ['Furniture', 338000],
        ['Office', 259000],
        ['Lifestyle', 153600],
      ],
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'bar',
      title: 'Markets against plan',
      subtitle: 'Revenue with each region’s goal',
      x: 'region',
      y: ['revenue'],
      target: 'goal',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['region', 'revenue', 'goal'],
      ['text', 'number', 'number'],
      [
        ['North', 418260, 440000],
        ['South', 324636, 340000],
        ['East', 287178, 300000],
        ['West', 218526, 220000],
      ],
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'bar',
      title: 'Monthly net change',
      subtitle: 'Negative values',
      x: 'month',
      y: ['net_change'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['month', 'net_change'],
      ['date', 'number'],
      [12400, 8200, -3100, -7600, 2100, 9800, 14200, -1800, 6400, 11800, -4300, 15600].map((v, i) => [
        month(2024, i),
        v,
      ]),
    ),
  },
  {
    width: 'full',
    height: 240,
    widget: widget({
      type: 'bar',
      title: 'Units by product',
      subtitle: '64 products',
      x: 'product',
      y: ['units'],
      highlight: 'max',
      format: 'integer',
    }),
    result: (() => {
      const next = random(21);
      return table(
        ['product', 'units'],
        ['text', 'number'],
        skus.map((name) => [name, round(200 + next() * 2200)]),
      );
    })(),
  },
  {
    width: 'half',
    widget: widget({
      type: 'bar',
      title: 'Revenue by quarter',
      subtitle: 'This year against last year',
      x: 'quarter',
      y: ['revenue_2023', 'revenue_2024'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['quarter', 'revenue_2023', 'revenue_2024'],
      ['text', 'number', 'number'],
      [
        ['Q1', 198000, 234900],
        ['Q2', 241000, 304300],
        ['Q3', 262000, 329100],
        ['Q4', 318000, 390400],
      ],
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'stacked_bar',
      title: 'Orders by acquisition channel',
      subtitle: '10 channels by quarter; the smallest fold into Other',
      x: 'quarter',
      y: ['orders'],
      series: 'channel',
      format: 'integer',
    }),
    result: table(
      ['quarter', 'channel', 'orders'],
      ['text', 'text', 'number'],
      ['Q1 2024', 'Q2 2024', 'Q3 2024', 'Q4 2024'].flatMap((q, i) =>
        [
          'Search',
          'Direct',
          'Email',
          'Social',
          'Referral',
          'Affiliates',
          'Display',
          'Podcasts',
          'Events',
          'Print',
        ].map((channel, k) => [q, channel, round((1200 - k * 105) * (1 + i * 0.12))]),
      ),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'bar',
      title: 'Spend by cost centre',
      subtitle: 'Long category names',
      x: 'cost_centre',
      y: ['spend'],
      format: 'currency',
      currency: 'GBP',
    }),
    result: table(
      ['cost_centre', 'spend'],
      ['text', 'number'],
      [
        ['Research and development', 182000],
        ['Sales and marketing operations', 146000],
        ['General and administrative', 98000],
        ['Customer support and success', 76000],
        ['Facilities and infrastructure', 52000],
        ['Legal', 21000],
      ],
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'bar',
      title: 'Monthly revenue',
      subtitle: '2023 to 2024; switch to a line or area',
      x: 'month',
      y: ['revenue'],
      highlight: 'last',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['month', 'revenue'],
      ['date', 'number'],
      walk(77, 24, 62000, 2600, 9000).map((v, i) => [
        month(2023 + Math.floor(i / 12), i % 12),
        round(v, 100),
      ]),
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'histogram',
      title: 'Order value',
      subtitle: 'Orders per $20 band',
      x: 'bin_start',
      y: ['orders'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['bin_start', 'orders'],
      ['number', 'number'],
      Array.from({ length: 25 }, (_, i) => [
        i * 20,
        round(1400 * Math.exp(-((i - 6) ** 2) / 18) + 40 * (i < 20 ? 1 : 0.2)),
      ]),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'histogram',
      title: 'Delivery time',
      subtitle: 'Orders per half day',
      x: 'days',
      y: ['orders'],
    }),
    result: table(
      ['days', 'orders'],
      ['number', 'number'],
      Array.from({ length: 40 }, (_, i) => [
        i * 0.5,
        round(900 * Math.exp(-((i - 9) ** 2) / 30) + (i > 30 ? 4 : 20)),
      ]),
    ),
  },
];

export const others: Example[] = [
  {
    width: 'third',
    widget: widget({
      type: 'scatter',
      title: 'Order size and value',
      subtitle: '12 orders by channel',
      x: 'units',
      y: ['revenue'],
      series: 'channel',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['units', 'revenue', 'channel'],
      ['number', 'number', 'text'],
      [
        [1, 45, 'Online'],
        [2, 98, 'Retail'],
        [3, 155, 'Online'],
        [5, 265, 'Wholesale'],
        [2, 124, 'Retail'],
        [4, 340, 'Online'],
        [6, 410, 'Wholesale'],
        [1, 79, 'Online'],
        [3, 215, 'Retail'],
        [8, 560, 'Wholesale'],
        [4, 185, 'Online'],
        [2, 69, 'Retail'],
      ],
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'scatter',
      title: 'Ad spend and sign-ups',
      subtitle: '600 campaigns',
      x: 'spend',
      y: ['signups'],
      series: 'network',
      format: 'integer',
    }),
    result: (() => {
      const next = random(99);
      return table(
        ['spend', 'signups', 'network'],
        ['number', 'number', 'text'],
        Array.from({ length: 600 }, (_, i) => {
          const spend = 500 + next() * 24000;
          const network = i % 3 === 0 ? 'Search' : 'Social';
          const rate = network === 'Search' ? 0.022 : 0.014;
          return [round(spend), Math.max(0, round(spend * rate + (next() - 0.5) * 120)), network];
        }),
      );
    })(),
  },
  {
    width: 'full',
    height: 220,
    widget: widget({
      type: 'heatmap',
      title: 'Orders by weekday and hour',
      subtitle: 'Last 12 weeks',
      x: 'hour',
      y: ['orders'],
      series: 'weekday',
      format: 'integer',
    }),
    result: table(
      ['hour', 'weekday', 'orders'],
      ['text', 'text', 'number'],
      ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].flatMap((d, w) =>
        Array.from({ length: 24 }, (_, h) => {
          const peak = Math.max(0, Math.sin(((h - 7) / 16) * Math.PI));
          const weekend = w >= 5 ? 0.55 : 1;
          return [
            `${String(h).padStart(2, '0')}:00`,
            d,
            h < 6 && w < 5 ? null : round(20 + 380 * peak * weekend),
          ];
        }),
      ),
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'heatmap',
      title: 'Revenue by month and region',
      subtitle: '2024',
      x: 'month',
      y: ['revenue'],
      series: 'region',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['month', 'region', 'revenue'],
      ['date', 'text', 'number'],
      regions.flatMap((region, r) =>
        walk(60 + r, 12, 30000 - r * 4000, 800, 6000).map((v, i) => [month(2024, i), region, round(v, 10)]),
      ),
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'donut',
      title: 'Revenue by channel',
      subtitle: '2024',
      x: 'channel',
      y: ['revenue'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['channel', 'revenue'],
      ['text', 'number'],
      [
        ['Online', 711702],
        ['Retail', 374580],
        ['Wholesale', 162318],
      ],
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'donut',
      title: 'Tickets by topic',
      subtitle: '11 topics; the smallest fold into Other',
      x: 'topic',
      y: ['tickets'],
      format: 'integer',
    }),
    result: table(
      ['topic', 'tickets'],
      ['text', 'number'],
      [
        ['Delivery', 412],
        ['Returns', 318],
        ['Sizing', 266],
        ['Payment', 204],
        ['Damaged item', 151],
        ['Account access', 120],
        ['Discount codes', 86],
        ['Warranty', 61],
        ['Gift cards', 40],
        ['Press', 12],
        ['Other questions', 9],
      ],
    ),
  },
  {
    width: 'half',
    widget: widget({
      type: 'breakdown',
      title: 'Regional targets',
      subtitle: 'Revenue against each region’s goal',
      x: 'region',
      y: ['revenue'],
      target: 'goal',
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['region', 'revenue', 'goal'],
      ['text', 'number', 'number'],
      [
        ['North', 418260, 440000],
        ['South', 324636, 340000],
        ['East', 287178, 300000],
        ['West', 218526, 220000],
        ['Online marketplaces', 96400, 80000],
      ],
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'hbar',
      title: 'Customers by city',
      subtitle: '25 cities; lowest highlighted',
      x: 'city',
      y: ['customers'],
      highlight: 'min',
      format: 'integer',
    }),
    result: table(
      ['city', 'customers'],
      ['text', 'number'],
      [
        'London',
        'Manchester',
        'Birmingham',
        'Leeds',
        'Glasgow',
        'Bristol',
        'Edinburgh',
        'Liverpool',
        'Sheffield',
        'Cardiff',
        'Newcastle upon Tyne',
        'Nottingham',
        'Leicester',
        'Brighton and Hove',
        'Southampton',
        'Belfast',
        'Oxford',
        'Cambridge',
        'York',
        'Bath',
        'Aberdeen',
        'Exeter',
        'Norwich',
        'Inverness',
        'Truro',
      ].map((city, i) => [city, round(1650 * Math.exp(-i / 7))]),
    ),
  },
];

export const edges: Example[] = [
  {
    width: 'third',
    widget: widget({
      type: 'line',
      title: 'Revenue',
      subtitle: 'The query returned nothing',
      x: 'month',
      y: ['revenue'],
    }),
    result: table(['month', 'revenue'], ['date', 'number'], []),
  },
  {
    width: 'third',
    widget: widget({
      type: 'bar',
      title: 'Status',
      subtitle: 'The y column holds text',
      x: 'region',
      y: ['status'],
    }),
    result: table(
      ['region', 'status'],
      ['text', 'text'],
      [
        ['North', 'open'],
        ['South', 'closed'],
      ],
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'scatter',
      title: 'Revenue by region',
      subtitle: 'Scatter with a text x',
      x: 'region',
      y: ['revenue'],
    }),
    result: table(
      ['region', 'revenue'],
      ['text', 'number'],
      [
        ['North', 4],
        ['South', 3],
      ],
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'donut',
      title: 'Refunds by reason',
      subtitle: 'Every value is zero',
      x: 'reason',
      y: ['refunds'],
    }),
    result: table(
      ['reason', 'refunds'],
      ['text', 'number'],
      [
        ['Late', 0],
        ['Damaged', 0],
      ],
    ),
  },
  {
    width: 'third',
    widget: widget({
      type: 'stacked_bar',
      title: 'Units by store',
      subtitle: 'One row',
      x: 'store',
      y: ['units'],
      series: 'kind',
    }),
    result: table(['store', 'kind', 'units'], ['text', 'text', 'number'], [['Leeds', 'New', 42]]),
  },
  {
    width: 'third',
    widget: widget({
      type: 'area',
      title: 'Balance',
      subtitle: 'Nulls and negatives',
      x: 'day',
      y: ['balance'],
      format: 'currency',
      currency: 'USD',
    }),
    result: table(
      ['day', 'balance'],
      ['date', 'number'],
      [1200, 800, null, -300, -900, null, 400, 1800, null, 2600].map((v, i) => [day('2024-05-01', i), v]),
    ),
  },
];
