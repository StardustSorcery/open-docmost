import {
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  BASE_PROPERTY_TYPES,
  BASE_TEMPLATE_TYPES,
  BASE_VIEW_TYPES,
  type BasePropertyType,
  type BasePropertyTypeOptions,
  type BaseTemplateType,
  type BaseViewConfig,
  type BaseViewType,
  type ConvertPageToBaseRequest,
  type CreateBasePropertyRequest,
  type CreateBaseRequest,
  type CreateBaseViewRequest,
  type DeleteBasePropertyRequest,
  type DeleteBaseViewRequest,
  type GetBaseInfoRequest,
  type MoveBasePropertyRequest,
  type UpdateBasePropertyRequest,
  type UpdateBaseViewRequest,
} from '../../open-base.interfaces';

export class CreateBaseDto implements CreateBaseRequest {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  parentPageId?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  spaceId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  icon?: string;

  @IsOptional()
  @IsIn(BASE_TEMPLATE_TYPES)
  template?: BaseTemplateType;
}

export class ConvertPageToBaseDto implements ConvertPageToBaseRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsIn(BASE_TEMPLATE_TYPES)
  template?: BaseTemplateType;
}

export class GetBaseInfoDto implements GetBaseInfoRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsString()
  shareId?: string;

  @IsOptional()
  @IsString()
  spaceSlug?: string;
}

export class CreateBasePropertyDto implements CreateBasePropertyRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsIn(BASE_PROPERTY_TYPES)
  type: BasePropertyType;

  @IsOptional()
  @IsObject()
  typeOptions?: BasePropertyTypeOptions;

  @IsOptional()
  @IsString()
  afterPropertyId?: string | null;

  @IsOptional()
  @IsString()
  beforePropertyId?: string | null;
}

export class UpdateBasePropertyDto implements UpdateBasePropertyRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  propertyId: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(BASE_PROPERTY_TYPES)
  type?: BasePropertyType;

  @IsOptional()
  @IsObject()
  typeOptions?: BasePropertyTypeOptions;
}

export class MoveBasePropertyDto implements MoveBasePropertyRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  propertyId: string;

  @IsOptional()
  @IsString()
  afterPropertyId?: string | null;

  @IsOptional()
  @IsString()
  beforePropertyId?: string | null;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  viewId?: string;
}

export class DeleteBasePropertyDto implements DeleteBasePropertyRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  propertyId: string;
}

export class CreateBaseViewDto implements CreateBaseViewRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(BASE_VIEW_TYPES)
  type?: BaseViewType;

  @IsOptional()
  @IsObject()
  config?: BaseViewConfig;

  @IsOptional()
  @IsString()
  afterViewId?: string | null;
}

export class UpdateBaseViewDto implements UpdateBaseViewRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  viewId: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(BASE_VIEW_TYPES)
  type?: BaseViewType;

  @IsOptional()
  @IsObject()
  config?: Partial<BaseViewConfig>;

  @IsOptional()
  @IsString()
  afterViewId?: string | null;

  @IsOptional()
  @IsString()
  beforeViewId?: string | null;
}

export class DeleteBaseViewDto implements DeleteBaseViewRequest {
  @IsString()
  @IsNotEmpty()
  pageId: string;

  @IsString()
  @IsNotEmpty()
  viewId: string;
}
