import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Min,
  Validate,
  ValidateNested,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';
import {
  BASE_FILTER_CONJUNCTIONS,
  BASE_FILTER_OPERATORS,
  BASE_SORT_DIRECTIONS,
  BaseCellPatchMap,
  BaseFilterCondition,
  BaseFilterConjunction,
  BaseFilterOperator,
  BaseSortDirection,
  BaseSortRule,
  CreateBaseRowRequest,
  DeleteBaseRowsRequest,
  EnsureBaseRowPageRequest,
  ExportBaseCsvRequest,
  GetBaseRowByBodyPageRequest,
  GetBaseRowPageContentRequest,
  MoveBaseRowRequest,
  QueryBaseRowsRequest,
  UpdateBaseRowCellsRequest,
} from '../../open-base.interfaces';

@ValidatorConstraint({ name: 'isBaseFilterValue', async: false })
export class IsBaseFilterValueConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, _args: ValidationArguments): boolean {
    if (value === undefined || value === null) {
      return true;
    }
    if (typeof value === 'string' || typeof value === 'boolean') {
      return true;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value);
    }
    if (Array.isArray(value)) {
      return value.every((item) => typeof item === 'string');
    }
    return false;
  }

  defaultMessage(_args: ValidationArguments): string {
    return 'Filter value must be a string, finite number, boolean, string[], or null';
  }
}

@ValidatorConstraint({ name: 'isBaseCellPatchMap', async: false })
export class IsBaseCellPatchMapConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, _args: ValidationArguments): boolean {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return false;
    }
    return true;
  }

  defaultMessage(_args: ValidationArguments): string {
    return 'Cells payload must be a plain key-value object';
  }
}

export class BaseFilterConditionDto implements BaseFilterCondition {
  @IsOptional()
  @IsString()
  id: string = '';

  @IsString()
  @IsNotEmpty()
  propertyId: string;

  @IsIn(BASE_FILTER_OPERATORS)
  operator: BaseFilterOperator;

  @IsOptional()
  @Validate(IsBaseFilterValueConstraint)
  value?: string | number | boolean | string[] | null;
}

export class BaseSortRuleDto implements BaseSortRule {
  @IsString()
  @IsNotEmpty()
  propertyId: string;

  @IsIn(BASE_SORT_DIRECTIONS)
  direction: BaseSortDirection;
}

export class QueryBaseRowsDto implements QueryBaseRowsRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsString()
  shareId?: string;

  @IsOptional()
  @IsString()
  spaceSlug?: string;

  @IsOptional()
  @IsString()
  viewId?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BaseFilterConditionDto)
  filters?: BaseFilterConditionDto[];

  @IsOptional()
  @IsIn(BASE_FILTER_CONJUNCTIONS)
  filterConjunction?: BaseFilterConjunction;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BaseSortRuleDto)
  sorts?: BaseSortRuleDto[];

  @IsOptional()
  @IsString()
  groupByPropertyId?: string | null;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;

  @IsOptional()
  @IsString()
  rowId?: string;
}

export class CreateBaseRowDto implements CreateBaseRowRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsObject()
  @Validate(IsBaseCellPatchMapConstraint)
  cells?: BaseCellPatchMap;

  @IsOptional()
  @IsString()
  afterRowId?: string | null;

  @IsOptional()
  @IsString()
  beforeRowId?: string | null;
}

export class UpdateBaseRowCellsDto implements UpdateBaseRowCellsRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  rowId: string;

  @IsObject()
  @Validate(IsBaseCellPatchMapConstraint)
  cells: BaseCellPatchMap;
}

export class MoveBaseRowDto implements MoveBaseRowRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  rowId: string;

  @IsOptional()
  @IsString()
  afterRowId?: string | null;

  @IsOptional()
  @IsString()
  beforeRowId?: string | null;

  @IsOptional()
  @IsObject()
  @Validate(IsBaseCellPatchMapConstraint)
  groupPatch?: BaseCellPatchMap;
}

export class DeleteBaseRowsDto implements DeleteBaseRowsRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsString()
  rowId?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  rowIds?: string[];
}

export class ExportBaseCsvDto implements ExportBaseCsvRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsString()
  shareId?: string;

  @IsOptional()
  @IsString()
  spaceSlug?: string;

  @IsOptional()
  @IsString()
  viewId?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BaseFilterConditionDto)
  filters?: BaseFilterConditionDto[];

  @IsOptional()
  @IsIn(BASE_FILTER_CONJUNCTIONS)
  filterConjunction?: BaseFilterConjunction;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BaseSortRuleDto)
  sorts?: BaseSortRuleDto[];

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  visiblePropertyIds?: string[];
}

export class EnsureBaseRowPageDto implements EnsureBaseRowPageRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  rowId: string;
}

export class GetBaseRowPageContentDto implements GetBaseRowPageContentRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  rowId: string;

  @IsOptional()
  @IsString()
  shareId?: string;

  @IsOptional()
  @IsString()
  spaceSlug?: string;
}

export class GetBaseRowByBodyPageDto implements GetBaseRowByBodyPageRequest {
  @IsString()
  @IsNotEmpty()
  bodyPageId: string;

  @IsOptional()
  @IsString()
  shareId?: string;

  @IsOptional()
  @IsString()
  spaceSlug?: string;
}
