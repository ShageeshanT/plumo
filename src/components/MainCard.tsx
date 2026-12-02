// Adapted from Berry ui-component/cards/MainCard.jsx (MIT).
import type { CardProps } from '@mui/material';
import type { ComponentType, ReactNode } from 'react';
import BerryMainCard from '../berry/ui-component/cards/MainCard';

type MainCardProps = Omit<CardProps, 'title' | 'content'> & {
  title?: ReactNode;
  secondary?: ReactNode;
  content?: boolean;
  border?: boolean;
};
const Card = BerryMainCard as ComponentType<MainCardProps>;

export function MainCard({
  title,
  secondary,
  children,
  content = true,
  ...props
}: MainCardProps) {
  return <Card {...props} title={title} secondary={secondary} content={content}>{children}</Card>;
}
