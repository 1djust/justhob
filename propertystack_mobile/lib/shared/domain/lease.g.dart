// GENERATED CODE - DO NOT MODIFY BY HAND

part of 'lease.dart';

// **************************************************************************
// JsonSerializableGenerator
// **************************************************************************

_$LeaseImpl _$$LeaseImplFromJson(Map<String, dynamic> json) => _$LeaseImpl(
      id: json['id'] as String,
      tenantId: json['tenantId'] as String,
      propertyId: json['propertyId'] as String,
      startDate: DateTime.parse(json['startDate'] as String),
      endDate: json['endDate'] == null
          ? null
          : DateTime.parse(json['endDate'] as String),
      yearlyRent: (json['yearlyRent'] as num).toDouble(),
      status: json['status'] as String,
      agreementText: json['agreementText'] as String?,
      rejectionReason: json['rejectionReason'] as String?,
      signatureUrl: json['signatureUrl'] as String?,
      managerSignature: json['managerSignature'] as String?,
      landlordSignature: json['landlordSignature'] as String?,
      landlordSignedAt: json['landlordSignedAt'] == null
          ? null
          : DateTime.parse(json['landlordSignedAt'] as String),
      legalDocUrl: json['legalDocUrl'] as String?,
      executedDocUrl: json['executedDocUrl'] as String?,
      property: json['property'] == null
          ? null
          : Property.fromJson(json['property'] as Map<String, dynamic>),
      unit: json['unit'] == null
          ? null
          : LeaseUnit.fromJson(json['unit'] as Map<String, dynamic>),
      paymentInfo: json['paymentInfo'] == null
          ? null
          : PaymentInfo.fromJson(json['paymentInfo'] as Map<String, dynamic>),
      renewalOffers: (json['renewalOffers'] as List<dynamic>?)
          ?.map((e) => LeaseRenewalOffer.fromJson(e as Map<String, dynamic>))
          .toList(),
    );

Map<String, dynamic> _$$LeaseImplToJson(_$LeaseImpl instance) =>
    <String, dynamic>{
      'id': instance.id,
      'tenantId': instance.tenantId,
      'propertyId': instance.propertyId,
      'startDate': instance.startDate.toIso8601String(),
      'endDate': instance.endDate?.toIso8601String(),
      'yearlyRent': instance.yearlyRent,
      'status': instance.status,
      'agreementText': instance.agreementText,
      'rejectionReason': instance.rejectionReason,
      'signatureUrl': instance.signatureUrl,
      'managerSignature': instance.managerSignature,
      'landlordSignature': instance.landlordSignature,
      'landlordSignedAt': instance.landlordSignedAt?.toIso8601String(),
      'legalDocUrl': instance.legalDocUrl,
      'executedDocUrl': instance.executedDocUrl,
      'property': instance.property,
      'unit': instance.unit,
      'paymentInfo': instance.paymentInfo,
      'renewalOffers': instance.renewalOffers,
    };
