import { Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { formatValue } from '../format';
import type { QueryResult } from '../types';

export function DataTable({ result, height = 360 }: { result: QueryResult; height?: number | string }) {
  if (!result.rows.length)
    return (
      <Typography color="text.secondary" sx={{ p: 3 }}>
        No rows returned.
      </Typography>
    );
  return (
    <>
      <TableContainer sx={{ maxHeight: height }}>
        <Table size="small" stickyHeader aria-label="Query results">
          <TableHead>
            <TableRow>
              {result.columns.map((column, i) => (
                <TableCell key={column} align={result.types[i] === 'number' ? 'right' : 'left'}>
                  {column}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {result.rows.map((row, i) => (
              <TableRow hover key={i}>
                {row.map((value, j) => (
                  <TableCell
                    key={j}
                    align={result.types[j] === 'number' ? 'right' : 'left'}
                    sx={{ whiteSpace: 'nowrap', maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis' }}
                  >
                    {formatValue(value)}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      {result.truncated && (
        <Typography variant="caption" color="text.secondary" sx={{ p: 2, display: 'block' }}>
          Showing the returned rows. Results were truncated.
        </Typography>
      )}
    </>
  );
}
