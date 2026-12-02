// Adapted from Berry layout/MainLayout/{Header,Sidebar,MenuList} and Sidebar/MenuCard (MIT).
import { useState, type ReactNode } from 'react';
import {
  Avatar,
  Badge,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Drawer,
  IconButton,
  InputAdornment,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  MenuList,
  OutlinedInput,
  Stack,
  TextField,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import {
  IconAdjustmentsHorizontal,
  IconDatabase,
  IconDots,
  IconFolder,
  IconHistory,
  IconMenu2,
  IconPin,
  IconPlugConnected,
  IconSearch,
  IconSettings,
  IconX,
} from '@tabler/icons-react';
import { basename } from '../format';
import { ChatPanel } from './ChatPanel';
import { usePopupState, bindTrigger } from 'material-ui-popup-state/hooks';
import { BerryPopover } from './BerryPopover';
import type {
  DashboardView,
  ConnectionStatus,
  DashboardMeta,
  FolderInfo,
  Settings,
  TableInfo,
} from '../types';

interface Props {
  children: ReactNode;
  view: DashboardView | null;
  generating: boolean;
  pending: string;
  progress: string[];
  elapsed: number;
  error: string;
  canUndo: boolean;
  onSend: (text: string) => void;
  onUndo: () => void;
  onRetry: () => void;
  folder: FolderInfo | null;
  saved: DashboardMeta[];
  currentId?: string;
  settings: Settings;
  status: ConnectionStatus | null;
  disabled: boolean;
  watch: boolean;
  onWatch: (enabled: boolean) => void;
  onFolder: (path?: string) => void;
  onNew: () => void;
  onOpen: (id: string) => void;
  onTable: (table: TableInfo) => void;
  onConnections: () => void;
  onSearch: () => void;
  onManage: (action: 'rename' | 'duplicate' | 'pin' | 'delete', item: DashboardMeta, title?: string) => void;
}
export function MainLayout(p: Props) {
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem('plumo.sidebar.expanded') !== 'false';
    } catch {
      return true;
    }
  }),
    [mobile, setMobile] = useState(false);
  const [menu, setMenu] = useState<{ anchor: HTMLElement; item: DashboardMeta } | null>(null);
  const [recent, setRecent] = useState<HTMLElement | null>(null);
  const [edit, setEdit] = useState<{ kind: 'rename' | 'delete'; item: DashboardMeta } | null>(null);
  const [title, setTitle] = useState('');
  const history = usePopupState({ variant: 'popper', popupId: 'chat-history' });
  const tables = usePopupState({ variant: 'popper', popupId: 'data-tables' });
  const connected = !!((p.status?.codex.installed && p.status.codex.signed_in) || p.status?.claude.has_key);
  const closeMobile = () => setMobile(false);
  const toggleSidebar = () => {
    if (!desktop) {
      setMobile(!mobile);
      return;
    }
    const next = !expanded;
    setExpanded(next);
    try {
      localStorage.setItem('plumo.sidebar.expanded', String(next));
    } catch {
      /* The sidebar remains usable when storage is disabled. */
    }
  };
  const sidebar = (
    <ChatPanel
      view={p.view}
      folder={p.folder}
      pending={p.pending}
      generating={p.generating}
      progress={p.progress}
      elapsed={p.elapsed}
      error={p.error}
      canUndo={p.canUndo}
      disabled={p.disabled}
      watch={p.watch}
      collapsed={desktop && !expanded}
      onNew={p.onNew}
      onHistory={(anchor) => {
        tables.close();
        history.toggle(anchor);
      }}
      onRecent={setRecent}
      onFolder={() => p.onFolder()}
      onWatch={p.onWatch}
      onSend={p.onSend}
      onUndo={p.onUndo}
      onRetry={p.onRetry}
    />
  );
  return (
    <>
      <Box
        component="header"
        className="app-header no-print"
        sx={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          height: 88,
          display: 'flex',
          alignItems: 'center',
          p: 2,
          gap: 2,
          bgcolor: 'background.default',
          zIndex: 1200,
        }}
      >
        <Stack
          direction="row"
          alignItems="center"
          sx={{
            width: { xs: 'auto', md: 288 },
            flexShrink: 0,
            justifyContent: 'space-between',
            transition: theme.transitions.create('width'),
          }}
        >
          <IconButton
            aria-label="New dashboard home"
            onClick={p.onNew}
            disabled={p.disabled}
            sx={{ p: 0, display: { xs: 'none', sm: 'flex' } }}
          >
            <img
              src="/plumo-logo.png"
              alt="Plumo"
              style={{ width: 'auto', height: 34, objectFit: 'contain' }}
            />
          </IconButton>
          <IconButton
            aria-label="Toggle sidebar"
            aria-expanded={desktop ? expanded : mobile}
            aria-controls="chat-sidebar"
            onClick={toggleSidebar}
            sx={{
              width: 34,
              height: 34,
              borderRadius: 1,
              color: 'secondary.dark',
              bgcolor: theme.palette.mode === 'dark' ? '#35335a' : 'secondary.light',
              transition: 'all .2s ease-in-out',
              '&:hover': { bgcolor: 'secondary.main', color: '#fff' },
            }}
          >
            <IconMenu2 size={20} stroke={1.5} />
          </IconButton>
        </Stack>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            position: 'relative',
            width: { xs: 'auto', md: 250, lg: 434 },
            flex: { xs: 1, sm: 'initial' },
          }}
        >
          <OutlinedInput
            fullWidth
            placeholder="Search"
            value=""
            onClick={p.onSearch}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                p.onSearch();
              }
            }}
            startAdornment={
              <InputAdornment position="start">
                <IconSearch size={16} stroke={1.5} />
              </InputAdornment>
            }
            endAdornment={
              <InputAdornment position="end">
                <Tooltip title="Ask AI">
                  <IconButton
                    aria-label="Ask AI"
                    disabled={p.disabled}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (desktop) setExpanded(true);
                      else setMobile(true);
                      requestAnimationFrame(() => document.getElementById('chat-composer')?.focus());
                    }}
                    sx={{
                      width: 34,
                      height: 34,
                      borderRadius: 1,
                      color: 'secondary.dark',
                      bgcolor: 'secondary.light',
                      '&:hover': { bgcolor: 'secondary.dark', color: 'secondary.light' },
                    }}
                  >
                    <IconAdjustmentsHorizontal size={20} stroke={1.5} />
                  </IconButton>
                </Tooltip>
              </InputAdornment>
            }
            slotProps={{
              input: {
                readOnly: true,
                'aria-label': 'Open command palette (Ctrl+K)',
                sx: { bgcolor: 'transparent', pl: 0.5, cursor: 'pointer', minWidth: 0 },
              },
            }}
            sx={{ px: 2, cursor: 'pointer' }}
          />
        </Box>
        <Box sx={{ flex: 1 }} />
        <Tooltip title="Data tables">
          <span>
            <IconButton
              aria-label="Data tables"
              disabled={p.disabled}
              {...bindTrigger(tables)}
              sx={{ width: 34, height: 34, borderRadius: 1, bgcolor: 'primary.light', color: 'primary.dark' }}
            >
              <IconDatabase size={20} />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={connected ? 'AI connected · Connections' : 'Connect an AI provider'}>
          <IconButton
            aria-label="AI connections"
            onClick={p.onConnections}
            sx={{ width: 34, height: 34, borderRadius: 1, bgcolor: 'warning.light', color: '#c79500' }}
          >
            <Badge color={connected ? 'success' : 'error'} variant="dot">
              <IconPlugConnected size={20} stroke={1.5} />
            </Badge>
          </IconButton>
        </Tooltip>
        <Button
          aria-label="Profile and connections"
          onClick={p.onConnections}
          sx={{
            borderRadius: 8,
            minWidth: 84,
            bgcolor: theme.palette.mode === 'dark' ? '#293955' : 'primary.light',
            px: 1,
            py: 0.75,
            gap: 1.5,
          }}
        >
          <Avatar src="/plumo-icon.png" alt="Your profile" sx={{ width: 34, height: 34, bgcolor: '#fff' }} />
          <IconSettings size={22} stroke={1.5} />
        </Button>
      </Box>
      {desktop ? (
        <Box
          component="aside"
          id="chat-sidebar"
          className="app-sidebar no-print"
          sx={{
            position: 'fixed',
            top: 88,
            bottom: 0,
            left: 0,
            width: expanded ? 320 : 72,
            bgcolor: 'background.default',
            overflow: 'hidden',
            transition: theme.transitions.create('width', {
              easing: theme.transitions.easing.sharp,
              duration:
                (expanded
                  ? theme.transitions.duration.enteringScreen
                  : theme.transitions.duration.leavingScreen) + 200,
            }),
          }}
        >
          {sidebar}
        </Box>
      ) : (
        <Drawer
          open={mobile}
          onClose={closeMobile}
          slotProps={{
            paper: {
              id: 'chat-sidebar',
              sx: { width: 320, maxWidth: '100vw', pt: 2, bgcolor: 'background.default' },
            },
          }}
        >
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ px: 2 }}>
            <Box
              component="img"
              src="/plumo-logo.png"
              alt="Plumo"
              sx={{ width: 'auto', height: 34, objectFit: 'contain' }}
            />
            <IconButton aria-label="Close sidebar" onClick={closeMobile}>
              <IconX />
            </IconButton>
          </Stack>
          {sidebar}
        </Drawer>
      )}
      <Box
        component="main"
        className="main-content"
        sx={{
          mt: '88px',
          ml: desktop ? (expanded ? '320px' : '72px') : 1.25,
          mr: { xs: 1, md: 2.5 },
          mb: 2.5,
          minHeight: 'calc(100vh - 88px)',
          p: { xs: 2, md: 2.5 },
          pb: 2.5,
          borderRadius: `${theme.shape.borderRadius}px ${theme.shape.borderRadius}px 0 0`,
          bgcolor: 'grey.100',
          minWidth: 0,
          transition: theme.transitions.create('margin', {
            easing: expanded ? theme.transitions.easing.easeOut : theme.transitions.easing.sharp,
            duration: theme.transitions.duration.shorter + 200,
          }),
        }}
      >
        {p.children}
      </Box>
      <BerryPopover state={history}>
        <Typography variant="h5" sx={{ p: 1.5 }}>
          Chat history
        </Typography>
        <MenuList
          autoFocusItem={history.isOpen}
          aria-label="Saved chats"
          disablePadding
          sx={{
            '& .MuiMenuItem-root': { borderRadius: `${theme.shape.borderRadius}px`, whiteSpace: 'normal' },
          }}
        >
          {[...p.saved]
            .sort((a, b) => Number(b.pinned) - Number(a.pinned))
            .map((item) => (
              <MenuItem
                key={item.id}
                selected={p.currentId === item.id}
                disabled={p.disabled}
                onClick={() => {
                  history.close();
                  p.onOpen(item.id);
                  closeMobile();
                }}
              >
                <ListItemIcon>{item.pinned ? <IconPin size={18} /> : <IconHistory size={18} />}</ListItemIcon>
                <ListItemText
                  primary={item.title}
                  secondary={item.question}
                  sx={{ minWidth: 0 }}
                  slotProps={{ primary: { noWrap: true }, secondary: { noWrap: true } }}
                />
                <IconButton
                  size="small"
                  disabled={p.disabled}
                  aria-label={'Manage ' + item.title}
                  aria-haspopup="menu"
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenu({ anchor: e.currentTarget, item });
                  }}
                >
                  <IconDots size={18} />
                </IconButton>
              </MenuItem>
            ))}
          {!p.saved.length && <MenuItem disabled>No chats yet</MenuItem>}
        </MenuList>
      </BerryPopover>
      <BerryPopover state={tables}>
        <Typography variant="h5" sx={{ px: 2, py: 1 }}>
          Folder data
        </Typography>
        <MenuList autoFocusItem={tables.isOpen} aria-label="Folder tables">
          {p.folder?.tables.map((table) => (
            <MenuItem
              key={table.name}
              onClick={() => {
                tables.close();
                p.onTable(table);
              }}
            >
              <ListItemIcon>
                <IconDatabase size={18} />
              </ListItemIcon>
              <ListItemText primary={table.name} secondary={table.rows.toLocaleString() + ' rows'} />
            </MenuItem>
          ))}
          {!p.folder?.tables.length && <MenuItem disabled>Open a folder to explore tables</MenuItem>}
        </MenuList>
      </BerryPopover>
      <Menu anchorEl={menu?.anchor} open={!!menu} onClose={() => setMenu(null)}>
        <MenuItem
          onClick={() => {
            if (menu) {
              setTitle(menu.item.title);
              setEdit({ kind: 'rename', item: menu.item });
            }
            setMenu(null);
          }}
        >
          Rename
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (menu) p.onManage('duplicate', menu.item);
            setMenu(null);
          }}
        >
          Duplicate
        </MenuItem>
        <MenuItem
          onClick={() => {
            if (menu) p.onManage('pin', menu.item);
            setMenu(null);
          }}
        >
          {menu?.item.pinned ? 'Unpin' : 'Pin'}
        </MenuItem>
        <Divider />
        <MenuItem
          sx={{ color: 'error.main' }}
          onClick={() => {
            if (menu) setEdit({ kind: 'delete', item: menu.item });
            setMenu(null);
          }}
        >
          Delete
        </MenuItem>
      </Menu>
      <Menu anchorEl={recent} open={!!recent} onClose={() => setRecent(null)}>
        {(p.settings.recent_folders ?? []).map((path) => (
          <MenuItem
            key={path}
            disabled={p.disabled}
            onClick={() => {
              setRecent(null);
              p.onFolder(path);
            }}
          >
            <ListItemIcon>
              <IconFolder size={18} />
            </ListItemIcon>
            <ListItemText primary={basename(path)} secondary={path} />
          </MenuItem>
        ))}
        {!p.settings.recent_folders?.length && <MenuItem disabled>No recent folders</MenuItem>}
      </Menu>
      <Dialog open={!!edit} onClose={() => setEdit(null)} fullWidth maxWidth="xs">
        <DialogTitle>{edit?.kind === 'rename' ? 'Rename dashboard' : 'Delete dashboard?'}</DialogTitle>
        <DialogContent>
          {edit?.kind === 'rename' ? (
            <TextField
              autoFocus
              fullWidth
              label="Dashboard title"
              value={title}
              sx={{ mt: 1 }}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && title.trim()) {
                  p.onManage('rename', edit.item, title.trim());
                  setEdit(null);
                }
              }}
            />
          ) : (
            <Typography>“{edit?.item.title}” will be deleted from this folder.</Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEdit(null)}>Cancel</Button>
          <Button
            variant="contained"
            color={edit?.kind === 'delete' ? 'error' : 'primary'}
            disabled={p.disabled || (edit?.kind === 'rename' && !title.trim())}
            onClick={() => {
              if (edit) p.onManage(edit.kind, edit.item, title.trim());
              setEdit(null);
            }}
          >
            {edit?.kind === 'rename' ? 'Save' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
