// Adapted from Berry views/dashboard/Default/chart-data/total-order-line-chart.jsx (MIT; see THIRD_PARTY_NOTICES.md).
// ==============================|| DASHBOARD - TOTAL ORDER LINE CHART ||============================== //

const chartOptions = {
  chart: {
    toolbar: { show: false },
    zoom: { enabled: false },
    sparkline: {
      enabled: true
    }
  },
  dataLabels: {
    enabled: false
  },
  colors: ['#fff'],
  fill: {
    type: 'solid',
    opacity: 1
  },
  stroke: {
    curve: 'smooth',
    width: 3
  },
  yaxis: {
    min: 0,
    max: 100,
    labels: { show: false }
  },
  tooltip: { fixed: { enabled: false }, x: { show: false }, y: { title: { formatter: () => 'Total Order' } }, marker: { show: false } }
};

export default chartOptions;
