/**
 * Tests for HubModuleStorageBoot and the shared lifetime of the Fizruk
 * and Nutrition writers on the Hub and module screens.
 *
 * Read hooks and the existing Finyk/Routine write hooks are mocked. Both
 * new write hooks register with the real registries, without opening SQLite.
 */

import { render } from "@testing-library/react-native";

const mockUseFinykDualWriteBoot = jest.fn();
const mockUseRoutineDualWriteBoot = jest.fn();
const mockUseFinykSqliteReadBoot = jest.fn();
const mockUseFinykMonoMirrorBoot = jest.fn();
const mockUseRoutineSqliteReadBoot = jest.fn();
const mockUseFizrukSqliteReadBoot = jest.fn();
const mockUseNutritionSqliteReadBoot = jest.fn();
let mockUserId: string | null = null;

jest.mock("@sergeant/api-client/react", () => ({
  useUser: () => ({
    data: mockUserId ? { user: { id: mockUserId } } : undefined,
  }),
}));
jest.mock("@/core/db/sqlite", () => ({
  getSqliteMigrationClient: jest.fn(),
}));

jest.mock("@/modules/finyk/hooks/useFinykDualWriteBoot", () => ({
  useFinykDualWriteBoot: () => mockUseFinykDualWriteBoot(),
}));
jest.mock("@/modules/routine/hooks/useRoutineDualWriteBoot", () => ({
  useRoutineDualWriteBoot: () => mockUseRoutineDualWriteBoot(),
}));
jest.mock("@/modules/finyk/hooks/useFinykSqliteReadBoot", () => ({
  useFinykSqliteReadBoot: () => mockUseFinykSqliteReadBoot(),
}));
jest.mock("@/modules/finyk/hooks/useFinykMonoMirrorBoot", () => ({
  useFinykMonoMirrorBoot: () => mockUseFinykMonoMirrorBoot(),
}));
jest.mock("@/modules/routine/hooks/useRoutineSqliteReadBoot", () => ({
  useRoutineSqliteReadBoot: () => mockUseRoutineSqliteReadBoot(),
}));
jest.mock("@/modules/fizruk/hooks/useFizrukSqliteReadBoot", () => ({
  useFizrukSqliteReadBoot: () => mockUseFizrukSqliteReadBoot(),
}));
jest.mock("@/modules/nutrition/hooks/useNutritionSqliteReadBoot", () => ({
  useNutritionSqliteReadBoot: () => mockUseNutritionSqliteReadBoot(),
}));

import { HubModuleStorageBoot } from "./HubModuleStorageBoot";
import { useFizrukDualWriteBoot } from "@/modules/fizruk/hooks/useFizrukDualWriteBoot";
import { isFizrukDualWriteRegistered } from "@/modules/fizruk/lib/sqliteWriter";
import { useNutritionDualWriteBoot } from "@/modules/nutrition/hooks/useNutritionDualWriteBoot";
import { isNutritionDualWriteRegistered } from "@/modules/nutrition/lib/sqliteWriter";

function ModuleWriters() {
  useFizrukDualWriteBoot();
  useNutritionDualWriteBoot();
  return null;
}

function HubWithModuleWriters({ modules = false }: { modules?: boolean }) {
  return (
    <>
      <HubModuleStorageBoot />
      {modules && <ModuleWriters />}
    </>
  );
}

beforeEach(() => {
  mockUserId = null;
  mockUseFinykDualWriteBoot.mockReset();
  mockUseRoutineDualWriteBoot.mockReset();
  mockUseFinykSqliteReadBoot.mockReset();
  mockUseFinykMonoMirrorBoot.mockReset();
  mockUseRoutineSqliteReadBoot.mockReset();
  mockUseFizrukSqliteReadBoot.mockReset();
  mockUseNutritionSqliteReadBoot.mockReset();
});

describe("HubModuleStorageBoot", () => {
  it("calls the read boots and the Finyk and Routine write boots on mount", () => {
    render(<HubModuleStorageBoot />);

    // Write registrations (settings mutation paths)
    expect(mockUseFinykDualWriteBoot).toHaveBeenCalledTimes(1);
    expect(mockUseRoutineDualWriteBoot).toHaveBeenCalledTimes(1);

    // Read caches (Hub aggregators + settings read paths)
    expect(mockUseFinykSqliteReadBoot).toHaveBeenCalledTimes(1);
    expect(mockUseFinykMonoMirrorBoot).toHaveBeenCalledTimes(1);
    expect(mockUseRoutineSqliteReadBoot).toHaveBeenCalledTimes(1);
    expect(mockUseFizrukSqliteReadBoot).toHaveBeenCalledTimes(1);
    expect(mockUseNutritionSqliteReadBoot).toHaveBeenCalledTimes(1);
  });

  it("renders no visible output (returns null)", () => {
    const { toJSON } = render(<HubModuleStorageBoot />);
    expect(toJSON()).toBeNull();
  });

  it("registers authenticated Hub writers and keeps them after a module unmounts", () => {
    const { rerender, unmount } = render(<HubWithModuleWriters />);
    expect(isFizrukDualWriteRegistered()).toBe(false);
    expect(isNutritionDualWriteRegistered()).toBe(false);

    mockUserId = "backup-owner";
    rerender(<HubWithModuleWriters />);
    expect(isFizrukDualWriteRegistered()).toBe(true);
    expect(isNutritionDualWriteRegistered()).toBe(true);

    rerender(<HubWithModuleWriters modules />);
    rerender(<HubWithModuleWriters />);
    expect(isFizrukDualWriteRegistered()).toBe(true);
    expect(isNutritionDualWriteRegistered()).toBe(true);

    unmount();
    expect(isFizrukDualWriteRegistered()).toBe(false);
    expect(isNutritionDualWriteRegistered()).toBe(false);
  });
});
