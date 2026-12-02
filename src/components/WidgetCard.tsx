// Adapted from Berry views/dashboard/Default/{EarningCard,TotalOrderLineChartCard,
// TotalGrowthBarChart,PopularCard}.jsx and ui-component/cards/TotalIncome{Dark,Light}Card.jsx (MIT).
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Avatar,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  ListItemIcon,
  Menu,
  MenuItem,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  IconArrowDownRight,
  IconArrowUpRight,
  IconCheck,
  IconCode,
  IconCopy,
  IconDatabase,
  IconDots,
  IconDownload,
  IconMaximize,
  IconSparkles,
  IconTrash,
  IconX,
} from '@tabler/icons-react';
import { command } from '../api';
import { chartOption, prepare, sparklineOption } from '../charts';
import { delta, fillTemplate, formatValue } from '../format';
import { useCountUp } from '../motion';
import { saveCsv } from '../exports';
import { chartTheme, type Appearance } from '../themes';
import type { DashboardView, QueryResult, Widget, WidgetData, WidgetKind } from '../types';
import { Chart } from './Chart';
import { DataTable } from './DataTable';
import { MainCard } from './MainCard';
import EarningCard from '../berry/cards/EarningCard';
import TotalOrderLineChartCard from '../berry/cards/TotalOrderLineChartCard';
import TotalIncomeDarkCard from '../berry/cards/TotalIncomeDarkCard';
import TotalIncomeLightCard from '../berry/cards/TotalIncomeLightCard';

type Notify = (message: string, error?: boolean) => void;
export interface WidgetCardProps {
  widget: Widget;
  data?: WidgetData;
  dashboardId: string;
  appearance: Appearance;
  kpiIndex: number;
  compact?: boolean;
  sparkline?: { widget: Widget; result: QueryResult };
  onMutate: (action: () => Promise<DashboardView>) => Promise<void>;
  notify: Notify;
  disabled?: boolean;
}
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const at = (result: QueryResult, name: string | null) => (name ? result.columns.indexOf(name) : -1);
const fmt = (value: number | null, w: Widget) => formatValue(value, w.format, w.currency);

function Change({ current, previous, widget }: { current: number; previous: number; widget: Widget }) {
  const change = delta(current, previous, widget.format);
  if (!change) return null;
  return (
    <Chip
      size="small"
      icon={change.up ? <IconArrowUpRight size={14} /> : <IconArrowDownRight size={14} />}
      label={change.text}
      sx={{
        height: 23,
        bgcolor: change.up ? 'success.light' : 'error.light',
        color: change.up ? '#087b36' : '#a91a1a',
        '& .MuiChip-icon': { color: 'inherit' },
      }}
    />
  );
}

function Sparkline({
  values,
  color,
  area = false,
}: {
  values: (number | null)[];
  color: string;
  area?: boolean;
}) {
  const option = useMemo(() => sparklineOption(values, color, area), [values, color, area]);
  return <Chart option={option} height={area ? 95 : 70} label="Trend" />;
}

function Kpi({
  widget: w,
  result: r,
  index,
  compact,
  menu,
  sparkline,
}: {
  widget: Widget;
  result: QueryResult;
  index: number;
  compact?: boolean;
  menu: ReactNode;
  sparkline?: WidgetCardProps['sparkline'];
}) {
  const value = number(r.rows[0]?.[at(r, w.y[0])]);
  const shown = useCountUp(value);
  const previous = number(r.rows[0]?.[at(r, w.compare)]);
  const target = number(r.rows[0]?.[at(r, w.target)]);
  const small = compact || index > 1;
  const light = small && index % 2 === 1;
  const change =
    value !== null && previous !== null ? (
      <Tooltip title={delta(value, previous, w.format)?.text ?? ''}>
        <Avatar
          sx={{
            width: 22,
            height: 22,
            bgcolor: index === 0 ? 'secondary.200' : 'primary.200',
            color: index === 0 ? 'secondary.dark' : 'primary.dark',
          }}
        >
          {value >= previous ? <IconArrowUpRight size={17} /> : <IconArrowDownRight size={17} />}
        </Avatar>
      </Tooltip>
    ) : null;
  const footer =
    target !== null && value !== null && target > 0 ? (
      <Box sx={{ mt: 1 }}>
        <LinearProgress
          variant="determinate"
          value={Math.min(100, Math.max(0, (value / target) * 100))}
          sx={{
            height: 5,
            borderRadius: 4,
            bgcolor: '#ffffff44',
            '& .MuiLinearProgress-bar': { bgcolor: light ? 'warning.dark' : '#fff' },
          }}
        />
        <Typography variant="caption" sx={{ color: light ? 'text.secondary' : 'rgba(255,255,255,0.8)' }}>
          {formatValue(value / target, 'percent')} of target · {fmt(target, w)}
        </Typography>
      </Box>
    ) : null;
  const props = { value: fmt(shown, w), label: w.title, menu, footer, change };
  return (
    <Box className="income-card" sx={{ height: '100%', '& > .MuiCard-root': { height: '100%' } }}>
      {small ? (
        light ? (
          <TotalIncomeLightCard {...props} />
        ) : (
          <TotalIncomeDarkCard {...props} />
        )
      ) : index === 0 ? (
        <EarningCard {...props} />
      ) : (
        <TotalOrderLineChartCard
          {...props}
          values={sparkline ? (prepare(sparkline.widget, sparkline.result).series[0]?.values ?? []) : []}
        />
      )}
    </Box>
  );
}

function Hero({ widget: w, result: r, menu }: { widget: Widget; result: QueryResult; menu: ReactNode }) {
  const value = number(r.rows[0]?.[at(r, w.y[0])]);
  const shown = useCountUp(value);
  const fill = (text: string | null) =>
    text ? fillTemplate(text, r.columns, r.rows[0], w.format, w.currency) : '';
  return (
    <MainCard
      sx={{
        height: '100%',
        minHeight: 240,
        position: 'relative',
        overflow: 'hidden',
        color: '#fff',
        background: (t) => `linear-gradient(120deg,${t.palette.secondary.dark},${t.palette.secondary.main})`,
        '&:after': {
          content: '""',
          width: 320,
          height: 320,
          borderRadius: '50%',
          bgcolor: '#ffffff0c',
          position: 'absolute',
          right: -80,
          top: -130,
        },
      }}
    >
      <Stack direction="row" justifyContent="space-between">
        <Chip
          icon={<IconSparkles size={16} />}
          label={w.title}
          sx={{ bgcolor: '#ffffff22', color: '#fff', '& .MuiChip-icon': { color: 'inherit' } }}
        />
        {menu}
      </Stack>
      {value !== null && (
        <Typography sx={{ fontSize: 42, fontWeight: 500, my: 2, color: '#fff' }}>{fmt(shown, w)}</Typography>
      )}
      <Typography variant="h3" sx={{ mb: 1, color: '#fff' }}>
        {fill(w.headline) || w.title}
      </Typography>
      <Typography sx={{ color: '#ffffffcc', maxWidth: 660 }}>{fill(w.body)}</Typography>
    </MainCard>
  );
}

function Breakdown({ widget: w, result: r }: { widget: Widget; result: QueryResult }) {
  const xi = Math.max(0, at(r, w.x)),
    yi = at(r, w.y[0]),
    ti = at(r, w.target);
  const total = r.rows.reduce((sum, row) => sum + (number(row[yi]) ?? 0), 0);
  return (
    <Stack spacing={2.5}>
      {r.rows.map((row, i) => {
        const value = number(row[yi]) ?? 0;
        const target = number(row[ti]);
        const percent = (target && target > 0 ? value / target : total > 0 ? value / total : 0) * 100;
        return (
          <Box key={i}>
            <Stack direction="row" justifyContent="space-between" sx={{ mb: 1 }}>
              <Typography variant="subtitle1">{formatValue(row[xi])}</Typography>
              <Typography variant="subtitle1">
                {fmt(value, w)}{' '}
                <Typography component="span" variant="caption" color="text.secondary">
                  ({percent.toFixed(1)}%)
                </Typography>
              </Typography>
            </Stack>
            <LinearProgress
              variant="determinate"
              value={Math.max(0, Math.min(100, percent))}
              color={i % 2 ? 'primary' : 'secondary'}
              sx={{ height: 7, borderRadius: 4 }}
            />
          </Box>
        );
      })}
    </Stack>
  );
}

function Popular({ widget: w, result: r }: { widget: Widget; result: QueryResult }) {
  const theme = useTheme();
  const [all, setAll] = useState(false);
  const xi = Math.max(0, at(r, w.x)),
    yi = at(r, w.y[0]),
    ci = at(r, w.compare),
    di = at(r, w.detail);
  const first = r.rows[0];
  return (
    <>
      {first && (
        <Box
          sx={{
            bgcolor: theme.palette.mode === 'dark' ? '#35335a' : 'secondary.light',
            borderRadius: 1,
            mb: 2,
            mt: -1,
            overflow: 'hidden',
          }}
        >
          <Box sx={{ p: 2, pb: 0 }}>
            <Stack direction="row" justifyContent="space-between">
              <Typography variant="subtitle1" color="secondary.dark">
                {formatValue(first[xi])}
              </Typography>
              <Typography variant="h4">{fmt(number(first[yi]), w)}</Typography>
            </Stack>
            <Typography variant="subtitle2" color="text.secondary">
              {di >= 0 ? formatValue(first[di]) : 'Leading result'}
            </Typography>
          </Box>
          <Sparkline
            values={r.rows.map((row) => number(row[yi]))}
            color={theme.palette.secondary[800]}
            area
          />
        </Box>
      )}
      {(all ? r.rows.slice(1) : r.rows.slice(1, 6)).map((row, i) => {
        const value = number(row[yi]) ?? 0;
        const previous = number(row[ci]);
        const up = previous !== null ? value >= previous : i + 1 < Math.ceil(r.rows.length / 2);
        return (
          <Box key={i} sx={{ py: 1.75, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
              <Typography variant="subtitle1">{formatValue(row[xi])}</Typography>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Typography variant="subtitle1">{fmt(value, w)}</Typography>
                <Avatar
                  variant="rounded"
                  sx={{
                    width: 16,
                    height: 16,
                    borderRadius: '5px',
                    color: up ? '#00a747' : '#d84315',
                    bgcolor: up ? 'success.light' : '#fbe9e7',
                  }}
                >
                  {up ? <IconArrowUpRight size={14} /> : <IconArrowDownRight size={14} />}
                </Avatar>
              </Stack>
            </Stack>
            {previous !== null ? (
              <Box sx={{ mt: 0.5 }}>
                <Change current={value} previous={previous} widget={w} />
              </Box>
            ) : (
              <Typography variant="subtitle2" color={up ? 'success.dark' : 'error.dark'}>
                {di >= 0 ? formatValue(row[di]) : `Rank ${i + 2}`}
              </Typography>
            )}
          </Box>
        );
      })}
      {r.rows.length > 6 && (
        <Button fullWidth sx={{ mt: 1 }} onClick={() => setAll(!all)}>
          {all ? 'Show less' : 'View all'}
        </Button>
      )}
    </>
  );
}

export function WidgetCard(props: WidgetCardProps) {
  const { widget: w, data, dashboardId, appearance, onMutate, notify, disabled } = props;
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [dialog, setDialog] = useState<'' | 'data' | 'sql' | 'full'>('');
  const [sql, setSql] = useState(w.sql);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [variant, setVariant] = useState<WidgetKind>(w.type);
  useEffect(() => setVariant(w.type), [w.type]);
  const result = data?.result;
  const chart = useMemo(
    () => (result ? chartOption({ ...w, type: variant }, result, chartTheme(appearance)) : null),
    [w, variant, result, appearance],
  );
  const colored =
    w.type === 'hero' ||
    (w.type === 'kpi' && !(props.compact || (props.kpiIndex > 1 && props.kpiIndex % 2 === 1)));
  const run = async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (e) {
      notify(String(e), true);
    }
  };
  const menu = (
    <IconButton
      size="small"
      disabled={disabled}
      aria-label={`Actions for ${w.title}`}
      aria-haspopup="menu"
      onClick={(e) => setAnchor(e.currentTarget)}
      sx={{
        color: 'inherit',
        opacity: 0.75,
        position: 'relative',
        zIndex: 2,
        bgcolor: colored ? '#ffffff11' : undefined,
        borderRadius: 1,
      }}
    >
      <IconDots size={20} />
    </IconButton>
  );
  const total = result
    ? result.rows.reduce((sum, row) => sum + (number(row[at(result, w.y[0])]) ?? 0), 0)
    : 0;
  const value =
    result && (variant === 'line' || variant === 'area')
      ? number(result.rows[result.rows.length - 1]?.[at(result, w.y[0])])
      : total;
  const variants: WidgetKind[] = ['bar', 'line', 'area', 'stacked_bar', 'hbar'].includes(w.type)
    ? ['bar', 'line', 'area', 'stacked_bar', 'hbar']
    : [w.type];
  const content = (full = false) => {
    if (!result) return <Alert severity="warning">{data?.error ?? 'No data returned.'}</Alert>;
    if (w.type === 'kpi' || w.type === 'hero')
      return (
        <Box sx={{ maxWidth: full ? 900 : undefined, mx: 'auto' }}>
          {w.type === 'kpi' ? (
            <Kpi {...props} index={props.kpiIndex} result={result} menu={null} />
          ) : (
            <Hero widget={w} result={result} menu={null} />
          )}
        </Box>
      );
    if (w.type === 'table') return <DataTable result={result} height={full ? '65vh' : 330} />;
    if (w.type === 'breakdown') return <Breakdown widget={w} result={result} />;
    if (w.type === 'list') return <Popular widget={w} result={result} />;
    return (
      <Box sx={{ position: 'relative' }}>
        <Chart
          option={chart!}
          height={full ? Math.max(350, window.innerHeight * 0.62) : 480}
          label={w.title}
        />
      </Box>
    );
  };
  return (
    <>
      {w.type === 'kpi' && result ? (
        <Kpi {...props} index={props.kpiIndex} result={result} menu={menu} />
      ) : w.type === 'hero' && result ? (
        <Hero widget={w} result={result} menu={menu} />
      ) : (
        <MainCard sx={{ height: '100%' }}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="flex-start"
            spacing={1}
            sx={{ mb: 2.5 }}
          >
            <Box>
              <Typography
                variant={
                  w.type === 'list' || w.type === 'table' || w.type === 'breakdown' ? 'h4' : 'subtitle2'
                }
                color={w.type === 'list' ? 'text.primary' : 'text.secondary'}
              >
                {w.title}
              </Typography>
              {!['list', 'table', 'breakdown', 'kpi', 'hero'].includes(w.type) && (
                <Typography variant="h3" sx={{ mt: 0.75 }}>
                  {fmt(value, w)}
                </Typography>
              )}
              {w.subtitle && (
                <Typography variant="caption" color="text.secondary">
                  {w.subtitle}
                </Typography>
              )}
            </Box>
            <Stack direction="row" spacing={0.5} alignItems="center">
              {variants.length > 1 && (
                <TextField
                  select
                  value={variant}
                  onChange={(e) => setVariant(e.target.value as WidgetKind)}
                  slotProps={{ select: { inputProps: { 'aria-label': `Chart variant for ${w.title}` } } }}
                >
                  {variants.map((kind) => (
                    <MenuItem key={kind} value={kind}>
                      {
                        (
                          {
                            bar: 'Bar',
                            line: 'Line',
                            area: 'Area',
                            stacked_bar: 'Stacked bar',
                            hbar: 'Horizontal bar',
                          } as Record<string, string>
                        )[kind]
                      }
                    </MenuItem>
                  ))}
                </TextField>
              )}
              {menu}
            </Stack>
          </Stack>
          {content()}
        </MainCard>
      )}
      <Menu
        anchorEl={anchor}
        open={!!anchor}
        onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        {[
          ['View data', IconDatabase, () => setDialog('data')],
          [
            'Download CSV',
            IconDownload,
            () =>
              void run(async () => {
                if (result && (await saveCsv(w.title, result))) notify('CSV saved');
              }),
          ],
          [
            'Copy SQL',
            IconCopy,
            () =>
              void run(async () => {
                await navigator.clipboard.writeText(w.sql);
                notify('SQL copied');
              }),
          ],
          [
            'Edit SQL',
            IconCode,
            () => {
              setSql(w.sql);
              setError('');
              setDialog('sql');
            },
          ],
          ['Full screen', IconMaximize, () => setDialog('full')],
          [
            'Remove widget',
            IconTrash,
            () =>
              void run(async () => {
                await onMutate(() => command('remove_widget', { dashboardId, widgetId: w.id }));
                notify('Widget removed · Undo is available');
              }),
          ],
        ].map(([label, Icon, action]) => {
          const MenuIcon = Icon as typeof IconDatabase;
          return (
            <MenuItem
              key={String(label)}
              onClick={() => {
                setAnchor(null);
                (action as () => void)();
              }}
              disabled={disabled || (!result && label === 'Download CSV')}
              sx={{ color: label === 'Remove widget' ? 'error.main' : undefined }}
            >
              <ListItemIcon>
                <MenuIcon size={18} />
              </ListItemIcon>
              {String(label)}
            </MenuItem>
          );
        })}
      </Menu>
      <Dialog
        open={!!dialog}
        onClose={() => {
          if (!saving) setDialog('');
        }}
        fullWidth
        maxWidth={dialog === 'full' ? 'xl' : 'md'}
      >
        <DialogTitle>
          <Stack direction="row" justifyContent="space-between" alignItems="center">
            <span>{dialog === 'sql' ? 'Edit SQL' : dialog === 'data' ? 'View data' : w.title}</span>
            <IconButton disabled={saving} aria-label="Close widget dialog" onClick={() => setDialog('')}>
              <IconX size={20} />
            </IconButton>
          </Stack>
        </DialogTitle>
        <DialogContent dividers>
          {dialog !== 'full' && (
            <Typography variant="subtitle1" sx={{ mb: 2 }}>
              {w.title}
            </Typography>
          )}
          {dialog === 'sql' ? (
            <>
              <TextField
                fullWidth
                multiline
                minRows={10}
                maxRows={22}
                label="SQL query"
                value={sql}
                disabled={saving}
                onChange={(e) => setSql(e.target.value)}
                slotProps={{ input: { sx: { fontFamily: 'monospace', fontSize: 13 } } }}
              />
              {error && (
                <Alert severity="error" sx={{ mt: 2 }}>
                  {error}
                </Alert>
              )}
            </>
          ) : dialog === 'data' ? (
            result ? (
              <DataTable result={result} height="65vh" />
            ) : (
              <Alert severity="warning">{data?.error ?? 'No data'}</Alert>
            )
          ) : (
            content(true)
          )}
        </DialogContent>
        {dialog === 'sql' && (
          <DialogActions>
            <Button disabled={saving} onClick={() => setDialog('')}>
              Cancel
            </Button>
            <Button
              variant="contained"
              startIcon={<IconCheck size={18} />}
              disabled={saving || disabled || !sql.trim()}
              onClick={() => {
                setSaving(true);
                setError('');
                void onMutate(() => command('run_widget', { dashboardId, widgetId: w.id, sql }))
                  .then(() => {
                    setDialog('');
                    notify('SQL updated · Undo is available');
                  })
                  .catch((e) => setError(String(e)))
                  .finally(() => setSaving(false));
              }}
            >
              {saving ? 'Running query…' : 'Run and save'}
            </Button>
          </DialogActions>
        )}
      </Dialog>
    </>
  );
}
