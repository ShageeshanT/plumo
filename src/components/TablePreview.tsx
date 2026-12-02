import { useEffect, useState } from 'react';
import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  Divider,
  Drawer,
  IconButton,
  Stack,
  Typography,
} from '@mui/material';
import { IconX } from '@tabler/icons-react';
import { command } from '../api';
import { formatValue, plural } from '../format';
import type { TableInfo, TablePreview as Preview } from '../types';
import { DataTable } from './DataTable';

export function TablePreview({ table, onClose }: { table: TableInfo | null; onClose: () => void }) {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    setPreview(null);
    setError('');
    if (table)
      void command('preview_table', { table: table.name, limit: 100 })
        .then((next) => {
          if (active) setPreview(next);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, [table]);
  return (
    <Drawer
      anchor="right"
      open={!!table}
      onClose={onClose}
      slotProps={{ paper: { sx: { width: 860, maxWidth: '95vw' } } }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ p: 3 }}>
        <Box>
          <Typography variant="h3">{table?.name}</Typography>
          <Typography color="text.secondary" variant="caption">
            {table?.source} · {plural(preview?.rows ?? table?.rows ?? 0, 'row')}
          </Typography>
        </Box>
        <IconButton onClick={onClose} aria-label="Close table preview">
          <IconX size={22} />
        </IconButton>
      </Stack>
      <Divider />
      <Box sx={{ p: 3 }}>
        <Typography variant="h4" sx={{ mb: 2 }}>
          Columns
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 1.5 }}>
          {(preview?.columns ?? table?.columns ?? []).map((column) => (
            <Box
              key={column.name}
              sx={{ border: '1px solid', borderColor: 'divider', p: 1.5, borderRadius: 1 }}
            >
              <Stack direction="row" justifyContent="space-between" gap={1}>
                <Typography variant="subtitle1">{column.name}</Typography>
                <Chip label={column.dtype} size="small" sx={{ fontSize: 10, maxWidth: 130 }} />
              </Stack>
              <Typography variant="caption" color="text.secondary" component="div">
                {column.approx_unique === null
                  ? 'Unknown distinct count'
                  : `${column.approx_unique.toLocaleString()} distinct values`}
              </Typography>
              {(column.min !== null || column.max !== null) && (
                <Typography variant="caption" component="div">
                  {formatValue(column.min)} → {formatValue(column.max)}
                </Typography>
              )}
              {column.null_pct !== null && (
                <Typography variant="caption" color="text.secondary">
                  {column.null_pct.toFixed(1)}% null
                </Typography>
              )}
            </Box>
          ))}
        </Box>
      </Box>
      <Divider />
      <Box sx={{ p: 3 }}>
        <Typography variant="h4" sx={{ mb: 2 }}>
          First 100 rows
        </Typography>
        {error ? (
          <Alert severity="error">{error}</Alert>
        ) : preview ? (
          <DataTable result={preview.result} height="55vh" />
        ) : (
          <CircularProgress size={24} />
        )}
      </Box>
    </Drawer>
  );
}
