// Marketing figures shown on the dashboard. Keep these accurate: update them here.
const STATS = [
    { value: '50K+', label: 'Active Traders' },
    { value: '$2.5B+', label: 'Trading Volume' },
    { value: '99.9%', label: 'Uptime' },
    { value: '150+', label: 'Trading Pairs' },
];

const StatsBar = () => (
    <ul className='dashboard-stats'>
        {STATS.map(({ value, label }) => (
            <li key={label} className='dashboard-stats__item'>
                <span className='dashboard-stats__value'>{value}</span>
                <span className='dashboard-stats__label'>{label}</span>
            </li>
        ))}
    </ul>
);

export default StatsBar;
