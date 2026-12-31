// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'lease_unit.dart';

// **************************************************************************
// JsonSerializableGenerator
// **************************************************************************

_$LeaseUnitImpl _$$LeaseUnitImplFromJson(Map<String, dynamic> json) =>
    _$LeaseUnitImpl(
      id: json['id'] as String?,
      unitNumber: json['unitNumber'] as String?,
      type: json['type'] as String?,
      status: json['status'] as String?,
    );

Map<String, dynamic> _$$LeaseUnitImplToJson(_$LeaseUnitImpl instance) =>
    <String, dynamic>{
      'id': instance.id,
      'unitNumber': instance.unitNumber,
      'type': instance.type,
      'status': instance.status,
    };
