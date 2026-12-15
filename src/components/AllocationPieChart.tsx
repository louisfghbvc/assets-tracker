import type { FC } from 'react';
import {
    Cell,
    Pie,
    PieChart as RePieChart,
    ResponsiveContainer,
    Tooltip,
} from 'recharts';

export interface AllocationPieChartProps {
    data: Array<{ name: string; value: number }>;
    colors: string[];
}

export const AllocationPieChart: FC<AllocationPieChartProps> = ({ data, colors }) => {
    return (
        <ResponsiveContainer width="100%" height={300}>
            <RePieChart>
                <Pie
                    data={data}
                    cx="50%"
                    cy="50%"
                    innerRadius={80}
                    outerRadius={100}
                    paddingAngle={5}
                    dataKey="value"
                    stroke="none"
                >
                    {data.map((_entry, index) => (
                        <Cell
                            key={`cell-${index}`}
                            fill={colors[index % colors.length]}
                        />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={{
                        background: 'rgba(18, 18, 23, 0.9)',
                        border: '1px solid var(--glass-border)',
                        borderRadius: '12px',
                        color: '#fff',
                    }}
                    itemStyle={{ color: '#fff' }}
                    formatter={(value: any) => (value !== undefined ? `$${Number(value).toLocaleString()}` : '')}
                />
            </RePieChart>
        </ResponsiveContainer>
    );
};

export default AllocationPieChart;
