// Adapted from Berry views/dashboard/Default/TotalOrderLineChartCard.jsx (MIT; see THIRD_PARTY_NOTICES.md).

// material-ui
import { useTheme } from '@mui/material/styles';
import Avatar from '@mui/material/Avatar';
import Grid from '@mui/material/Grid';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import Box from '@mui/material/Box';

// third party
import Chart from 'react-apexcharts';
import { useReducedMotion } from 'framer-motion';

// project imports
import chartOptions from '../chart-data/total-order-line-chart';
import MainCard from '../ui-component/cards/MainCard';
import SkeletonTotalOrderCard from '../ui-component/cards/Skeleton/EarningCard';

// assets
import LocalMallOutlinedIcon from '@mui/icons-material/LocalMallOutlined';

// data

/** @param {{ isLoading?: boolean, value?: string, label?: string, menu?: import('react').ReactNode, change?: import('react').ReactNode, footer?: import('react').ReactNode, values?: (number | null)[] }} props */
export default function TotalOrderLineChartCard({ isLoading = false, value = '', label = '', menu = null, change = null, values = [], footer = null }) {
  const theme = useTheme();
  const reduced = useReducedMotion();

  return (
    <>
      {isLoading ? (
        <SkeletonTotalOrderCard />
      ) : (
        <MainCard
          border={false}
          content={false}
          sx={{
            bgcolor: 'primary.dark',
            color: '#fff',
            overflow: 'hidden',
            position: 'relative',
            '&>div': {
              position: 'relative',
              zIndex: 5
            },
            '&:after': {
              content: '""',
              position: 'absolute',
              width: 210,
              height: 210,
              background: theme.vars.palette.primary[800],
              borderRadius: '50%',
              top: { xs: -85 },
              right: { xs: -95 }
            },
            '&:before': {
              content: '""',
              position: 'absolute',
              width: 210,
              height: 210,
              background: theme.vars.palette.primary[800],
              borderRadius: '50%',
              top: { xs: -125 },
              right: { xs: -15 },
              opacity: 0.5
            }
          }}
        >
          <Box sx={{ p: 2.25 }}>
            <Stack direction="row" sx={{ justifyContent: 'space-between' }}>
              <Avatar
                variant="rounded"
                sx={{
                  ...theme.typography.largeAvatar,
                  borderRadius: 2,
                  bgcolor: 'primary.800',
                  color: 'common.white',
                  mt: 1
                }}
              >
                <LocalMallOutlinedIcon fontSize="inherit" />
              </Avatar>
              {menu}
            </Stack>

            <Grid sx={{ mb: 0.75 }}>
              <Grid container sx={{ alignItems: 'center' }}>
                <Grid size={6}>
                  <Box>
                    <Stack direction="row" sx={{ alignItems: 'center' }}>
                      <Typography sx={{ fontSize: '2.125rem', fontWeight: 500, mr: 1, mt: 1.75, mb: 0.75 }}>
                        {value}
                      </Typography>
                      {change}
                    </Stack>
                    <Typography
                      sx={{
                        fontSize: '1rem',
                        fontWeight: 500,
                        color: 'primary.200'
                      }}
                    >
                      {label}
                    </Typography>
                  </Box>
                </Grid>
                <Grid
                  size={6}
                  sx={{
                    '.apexcharts-tooltip.apexcharts-theme-light': {
                      color: theme.vars.palette.text.primary,
                      background: theme.vars.palette.background.default
                    }
                  }}
                >
                  <Box role="img" aria-label={`${label} trend`}>
                    <Chart options={{ ...chartOptions, chart: { ...chartOptions.chart, animations: { enabled: !reduced }, redrawOnParentResize: true }, yaxis: { labels: { show: false } }, tooltip: { ...chartOptions.tooltip, y: { title: { formatter: () => label } } } }} series={[{ name: label, data: values }]} type="line" height={90} />
                  </Box>
                </Grid>
              </Grid>
            </Grid>
            {footer}
          </Box>
        </MainCard>
      )}
    </>
  );
}

