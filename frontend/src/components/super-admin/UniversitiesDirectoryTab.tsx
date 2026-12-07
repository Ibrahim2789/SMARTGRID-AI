import React from 'react';
import {
  ArrowRightLeft,
  Building2,
  Eye,
  Layers,
  MoreHorizontal,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  UserPlus
} from 'lucide-react';
import { SuperAdminUniversitySummaryDTO } from '../../services/votingApi';
import {
  Badge,
  Button,
  DataTable,
  DataTableColumn,
  DropdownMenu,
  EmptyState,
  FilterBar,
  IconButton,
  ProgressBar,
  SegmentedTabs,
  Select
} from '../ui';
import { getOnboardingPct } from './superAdminHelpers';

export type UniversityStatusFilter = 'all' | 'active' | 'inactive' | 'pending_onboarding';
export type UniversitySortKey = 'name' | 'users' | 'onboarding' | 'published';

interface UniversitiesDirectoryTabProps {
  universities: SuperAdminUniversitySummaryDTO[];
  loading: boolean;
  activeInstitutionId: string;
  search: string;
  onSearchChange: (val: string) => void;
  statusFilter: UniversityStatusFilter;
  onStatusFilterChange: (val: UniversityStatusFilter) => void;
  sortBy: UniversitySortKey;
  onSortChange: (val: UniversitySortKey) => void;
  onInspectUniversity: (uniId: string) => void;
  onSwitchWorkspace: (uniId: string) => void;
  onOpenOnboarding: (uniId: string) => void;
  onEditUniversity: (uni: SuperAdminUniversitySummaryDTO) => void;
  onToggleStatus: (uni: SuperAdminUniversitySummaryDTO) => void;
  onManageAdmins: (uni: SuperAdminUniversitySummaryDTO) => void;
  onCreateUniversity: () => void;
  totalCount: number;
}

export const UniversitiesDirectoryTab: React.FC<UniversitiesDirectoryTabProps> = ({
  universities,
  loading,
  activeInstitutionId,
  search,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  sortBy,
  onSortChange,
  onInspectUniversity,
  onSwitchWorkspace,
  onOpenOnboarding,
  onEditUniversity,
  onToggleStatus,
  onManageAdmins,
  onCreateUniversity,
  totalCount
}) => {
  const columns: Array<DataTableColumn<SuperAdminUniversitySummaryDTO>> = [
    {
      key: 'identity',
      header: 'University & Campus',
      render: u => {
        const isCurrent = u.id === activeInstitutionId;
        return (
          <div className="space-y-1 min-w-[165px] max-w-[220px]">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center justify-center px-2 py-0.5 rounded-lg bg-[#062b42] text-[#f9f0e5] font-mono-tabular text-[11px] font-bold tracking-[0.03em]">
                {u.code}
              </span>
              <span className="font-semibold text-[13.5px] text-[#062b42] leading-snug">
                {u.name}
              </span>
              {isCurrent && (
                <Badge tone="cyan" dot>
                  Active View
                </Badge>
              )}
            </div>
            <div className="text-[11.5px] text-[#062b42]/65">
              {u.campusName} · {u.academicYear}
            </div>
            {u.registrarEmail && (
              <div className="text-[11px] font-mono-tabular text-[#062b42]/55 truncate">
                {u.registrarName || 'Registrar'} ({u.registrarEmail})
              </div>
            )}
          </div>
        );
      }
    },
    {
      key: 'status',
      header: 'Status',
      render: u =>
        u.isActive ? (
          <Badge tone="success" dot>
            Active
          </Badge>
        ) : (
          <Badge tone="error" dot>
            Deactivated
          </Badge>
        )
    },
    {
      key: 'onboarding',
      header: 'Onboarding',
      render: u => {
        const pct = getOnboardingPct(u);
        return (
          <div className="min-w-[118px] space-y-1.5" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between text-[11px] font-mono-tabular">
              <span
                className={
                  u.onboardingCompleted
                    ? 'text-[#14532d] font-semibold'
                    : 'text-[#92400e] font-semibold'
                }
              >
                {u.onboardingCompleted
                  ? 'Completed'
                  : `Stage ${u.onboardingProgress.completedStepsCount}/${u.onboardingProgress.totalSteps}`}
              </span>
              <span className="text-[#062b42]/62">{pct}%</span>
            </div>
            <ProgressBar
              value={pct}
              tone={u.onboardingCompleted ? 'success' : 'orange'}
              size="sm"
            />
            <button
              type="button"
              onClick={() => onOpenOnboarding(u.id)}
              className="text-[11px] font-semibold text-[#ff4a22] hover:text-[#062b42] underline cursor-pointer inline-flex items-center gap-1 transition-colors"
            >
              <Layers className="w-3 h-3" />
              <span>{u.onboardingCompleted ? 'Inspect Setup' : 'Resume Setup'}</span>
            </button>
          </div>
        );
      }
    },
    {
      key: 'footprint',
      header: 'Academic Footprint',
      render: u => (
        <div className="font-mono-tabular text-[11.5px] text-[#062b42]/72 whitespace-nowrap space-y-0.5">
          <div>
            {u.counts.departments} depts · {u.counts.courses} courses
          </div>
          <div>
            {u.counts.batches} batches · {u.counts.rooms + u.counts.labs} rooms
          </div>
          <div>
            {u.counts.totalUsers} users · {u.counts.publishedTimetables} published
          </div>
        </div>
      )
    },
    {
      key: 'admins',
      header: 'Leadership',
      render: u => (
        <div className="space-y-1 min-w-[130px] max-w-[165px]" onClick={e => e.stopPropagation()}>
          {u.administrators.slice(0, 1).map(adm => (
            <div key={adm.id} className="text-[11.5px] truncate">
              <span className="font-semibold text-[#062b42] block truncate">{adm.name}</span>
              <span className="font-mono-tabular text-[11px] text-[#062b42]/60 block truncate">
                {adm.email}
              </span>
            </div>
          ))}
          {u.administrators.length === 0 && (
            <div className="text-[11.5px] text-[#92400e] font-medium">
              No administrator assigned
            </div>
          )}
          <button
            type="button"
            onClick={() => onManageAdmins(u)}
            className="text-[11px] font-semibold text-[#062b42] hover:text-[#ff4a22] underline cursor-pointer inline-flex items-center gap-1 pt-0.5 transition-colors"
          >
            <UserPlus className="w-3 h-3" />
            <span>Manage Admins ({u.administrators.length})</span>
          </button>
        </div>
      )
    }
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          value={statusFilter}
          onChange={v => onStatusFilterChange(v as UniversityStatusFilter)}
          layoutId="superadmin-directory-filter"
          ariaLabel="Filter universities by status"
          items={[
            { id: 'all', label: 'All', badge: totalCount },
            { id: 'active', label: 'Active' },
            { id: 'inactive', label: 'Suspended' },
            { id: 'pending_onboarding', label: 'Pending Setup' }
          ]}
        />
      </div>

      <FilterBar
        searchValue={search}
        onSearchChange={onSearchChange}
        searchPlaceholder="Search name, code, or campus..."
        actions={
          <div className="w-full sm:w-48 min-w-0 sm:shrink-0">
            <Select
              size="sm"
              aria-label="Sort universities"
              value={sortBy}
              onChange={e => onSortChange(e.target.value as UniversitySortKey)}
            >
              <option value="name">Sort: Name (A–Z)</option>
              <option value="onboarding">Sort: Onboarding %</option>
              <option value="users">Sort: Total Users</option>
              <option value="published">Sort: Published Grids</option>
            </Select>
          </div>
        }
      />

      <DataTable
        columns={columns}
        data={universities}
        keyExtractor={u => u.id}
        loading={loading}
        skeletonRows={5}
        caption="Multi-university tenant directory"
        onRowClick={u => onInspectUniversity(u.id)}
        rowActions={u => (
          <>
            <Button
              type="button"
              size="xs"
              variant="secondary"
              leftIcon={<Eye className="w-3 h-3" />}
              onClick={() => onInspectUniversity(u.id)}
            >
              Inspect
            </Button>
            <DropdownMenu
              align="right"
              trigger={
                <IconButton
                  type="button"
                  size="sm"
                  variant="outline"
                  aria-label={`More governance actions for ${u.name}`}
                  icon={<MoreHorizontal className="w-4 h-4" />}
                />
              }
              items={[
                {
                  id: 'workspace',
                  label: 'Open University Workspace',
                  icon: <ArrowRightLeft className="w-3.5 h-3.5 text-[#ff4a22]" />,
                  onSelect: () => onSwitchWorkspace(u.id)
                },
                {
                  id: 'edit',
                  label: 'Edit Institutional Profile',
                  icon: <Pencil className="w-3.5 h-3.5" />,
                  onSelect: () => onEditUniversity(u)
                },
                {
                  id: 'admins',
                  label: `Manage Admins (${u.administrators.length})`,
                  icon: <UserPlus className="w-3.5 h-3.5" />,
                  onSelect: () => onManageAdmins(u)
                },
                {
                  id: 'onboarding',
                  label: u.onboardingCompleted ? 'Inspect Onboarding Wizard' : 'Resume Onboarding',
                  icon: <Layers className="w-3.5 h-3.5" />,
                  onSelect: () => onOpenOnboarding(u.id)
                },
                {
                  id: 'toggle-status',
                  label: u.isActive ? 'Deactivate University' : 'Reactivate University',
                  icon: u.isActive ? (
                    <PauseCircle className="w-3.5 h-3.5" />
                  ) : (
                    <PlayCircle className="w-3.5 h-3.5 text-[#16a34a]" />
                  ),
                  destructive: u.isActive,
                  onSelect: () => onToggleStatus(u)
                }
              ]}
            />
          </>
        )}
        emptyState={
          <EmptyState
            icon={<Building2 className="w-6 h-6" />}
            title="No matching universities"
            description="Register a new university workspace or clear your active search filters."
            action={
              search || statusFilter !== 'all' ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    onSearchChange('');
                    onStatusFilterChange('all');
                  }}
                >
                  Clear Filters
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="primary"
                  fillStyle="filled"
                  size="sm"
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                  onClick={onCreateUniversity}
                >
                  Onboard New University
                </Button>
              )
            }
          />
        }
      />
    </div>
  );
};
